'use strict';

// El CDN del portal ignora/rompe el seek de ffmpeg sobre HTTP, pero si acepta
// peticiones Range normales (206). Por eso el relay salta por bytes: se estima
// el byte donde cae el segundo pedido, se pide una muestra, se lee el PTS real
// del primer PES de video y se corrige. Lo que se evita es descargar la pelicula
// entera hasta ese punto (30 min de pelicula pasaban de 60 s a menos de 1 s).
//
// El mismo lector reabre la conexion en el byte exacto donde se corto, asi que
// un corte del CDN a mitad de pelicula ya no obliga a reanudar desde cero.

const http = require('http');
const https = require('https');

const PACKET = 188;
const SYNC = 0x47;
const PROBE_BYTES = 64 * 1024;    // PAT + PMT + primeros PES de video
const MAX_STEPS = 3;              // iteraciones de correccion byte <-> tiempo
const TOLERANCE_S = 1.0;          // error aceptable del PTS localizado
const MAX_RECONNECTS = 20;        // cortes seguidos antes de rendirse
const RECONNECT_DELAY_MS = 200;
const REQUEST_TIMEOUT_MS = 20000;

const VIDEO_TYPES = new Set([0x01, 0x02, 0x1b, 0x24, 0xea]);

function transport(url) {
    return /^https:/i.test(url) ? https : http;
}

function buildHeaders(headers, from) {
    const out = Object.assign({}, headers || {});
    if (from > 0) out['Range'] = 'bytes=' + from + '-';
    return out;
}

function parseTotal(contentRange, contentLength) {
    if (contentRange) {
        const m = /\/(\d+)\s*$/.exec(contentRange);
        if (m) return Number(m[1]) || 0;
        return 0;
    }
    return Number(contentLength) || 0;
}

// Una sola peticion corta con Range: sirve para leer longitud total y PTS.
function fetchChunk(url, headers, from, bytes) {
    return new Promise((resolve) => {
        let req;
        try {
            req = transport(url).get(url, { headers: buildHeaders(headers, from), timeout: REQUEST_TIMEOUT_MS });
        } catch (_) {
            return resolve(null);
        }
        let buf = Buffer.alloc(0);
        let done = false;
        const finish = (out) => {
            if (done) return;
            done = true;
            try { req.destroy(); } catch (_) {}
            resolve(out);
        };
        req.on('response', (res) => {
            const status = res.statusCode;
            const total = parseTotal(res.headers['content-range'], res.headers['content-length']);
            if (status !== 200 && status !== 206) {
                res.resume();
                return finish(null);
            }
            // Con un desplazamiento > 0 un 200 significa que el servidor ignoro el
            // Range: el archivo llegaria desde el principio y el salto no existe.
            if (from > 0 && status !== 206) {
                res.resume();
                return finish(null);
            }
            res.on('data', (c) => {
                buf = Buffer.concat([buf, c]);
                if (buf.length >= bytes) finish({ buffer: buf, total, status });
            });
            res.on('end', () => finish({ buffer: buf, total, status }));
            res.on('aborted', () => finish({ buffer: buf, total, status }));
            res.on('error', () => finish({ buffer: buf, total, status }));
        });
        req.on('timeout', () => finish(null));
        req.on('error', () => finish(null));
    });
}

function lockOffset(buf) {
    for (let i = 0; i + PACKET * 3 <= buf.length; i++) {
        if (buf[i] === SYNC && buf[i + PACKET] === SYNC && buf[i + PACKET * 2] === SYNC) return i;
    }
    return -1;
}

function payloadStart(buf, i) {
    const afc = (buf[i + 3] >> 4) & 0x3;
    if (afc === 2) return -1;
    let p = i + 4;
    if (afc === 3) p += 1 + buf[i + 4];
    if (p >= i + PACKET || p + 3 > buf.length) return -1;
    return p;
}

function sectionOf(buf, p) {
    // pointer_field primero: la seccion empieza despues de el
    const start = p + 1 + buf[p];
    if (start + 3 > buf.length) return null;
    const tableId = buf[start];
    const length = ((buf[start + 1] & 0x0f) << 8) | buf[start + 2];
    const end = Math.min(buf.length, start + 3 + length);
    if (length < 4 || end <= start) return null;
    return { tableId, from: start, to: end };
}

function videoPid(buf, base) {
    let pmtPid = -1;
    for (let i = base; i + PACKET <= buf.length; i += PACKET) {
        if (buf[i] !== SYNC) break;
        if (((buf[i + 1] & 0x1f) << 8 | buf[i + 2]) !== 0) continue;
        if (!(buf[i + 1] & 0x40)) continue;
        const p = payloadStart(buf, i);
        if (p < 0) continue;
        const sec = sectionOf(buf, p);
        if (!sec || sec.tableId !== 0x00) continue;
        const from = sec.from;
        for (let q = from + 8; q + 4 <= sec.to; q += 4) {
            const program = (buf[q] << 8) | buf[q + 1];
            const pid = ((buf[q + 2] & 0x1f) << 8) | buf[q + 3];
            if (program !== 0 && pid !== 0x1fff) { pmtPid = pid; break; }
        }
        if (pmtPid >= 0) break;
    }
    if (pmtPid < 0) return -1;
    for (let i = base; i + PACKET <= buf.length; i += PACKET) {
        if (buf[i] !== SYNC) break;
        if ((((buf[i + 1] & 0x1f) << 8) | buf[i + 2]) !== pmtPid) continue;
        if (!(buf[i + 1] & 0x40)) continue;
        const p = payloadStart(buf, i);
        if (p < 0) continue;
        const sec = sectionOf(buf, p);
        if (!sec || sec.tableId !== 0x02) continue;
        const infoLen = ((buf[sec.from + 10] & 0x0f) << 8) | buf[sec.from + 11];
        let q = sec.from + 12 + infoLen;
        while (q + 5 <= sec.to) {
            const type = buf[q];
            const pid = ((buf[q + 1] & 0x1f) << 8) | buf[q + 2];
            const esLen = ((buf[q + 3] & 0x0f) << 8) | buf[q + 4];
            if (VIDEO_TYPES.has(type)) return pid;
            q += 5 + esLen;
        }
        return -1;
    }
    return -1;
}

function ptsOf(buf, p) {
    if (buf[p] !== 0x00 || buf[p + 1] !== 0x00 || buf[p + 2] !== 0x01) return null;
    const flags = buf[p + 7] >> 6;
    if (flags !== 0x2 && flags !== 0x3) return null;
    const hi = (buf[p + 9] & 0x0e) >> 1;
    const mid = (buf[p + 10] << 7) | (buf[p + 11] >> 1);
    const lo = (buf[p + 12] << 7) | (buf[p + 13] >> 1);
    return hi * 1073741824 + mid * 32768 + lo;
}

// Primer PTS de video del bloque, en segundos. Si no se encuentra PMT se usa
// cualquier PES como referencia: audio y video van sincronizados a menos de 1 s.
function firstVideoPts(buf) {
    const base = lockOffset(buf);
    if (base < 0) return null;
    const pid = videoPid(buf, base);
    const wanted = pid >= 0 ? pid : -1;
    let fallback = null;
    for (let i = base; i + PACKET <= buf.length; i += PACKET) {
        if (buf[i] !== SYNC) {
            // perdida de sincronismo: reenganchar en el siguiente byte valido
            i = -1;
            const again = lockOffset(buf.slice(base + PACKET));
            if (again < 0) break;
            i = base + PACKET + again - PACKET;
            continue;
        }
        if (!(buf[i + 1] & 0x40)) continue;
        const packetPid = ((buf[i + 1] & 0x1f) << 8) | buf[i + 2];
        if (packetPid === 0x1fff) continue;
        const p = payloadStart(buf, i);
        if (p < 0) continue;
        const pts = ptsOf(buf, p);
        if (pts == null) continue;
        if (packetPid === wanted) return pts / 90000;
        if (fallback == null && wanted < 0) fallback = pts / 90000;
    }
    return fallback;
}

// Busca el byte donde cae `target` segundos y devuelve tambien el PTS real de
// ese byte, que es lo que permite recortar exacto con -ss.
async function locate(opts) {
    const url = opts.url;
    const headers = opts.headers;
    const duration = Number(opts.duration) || 0;
    const target = Math.max(0, Number(opts.target) || 0);
    if (!duration) return null;

    let total = Number(opts.total) || 0;
    let offset = Math.max(0, Math.floor((target * total) / duration));
    const bytesPerSec = () => (total > 0 && duration > 0 ? total / duration : 0);

    let last = null;
    for (let step = 0; step < MAX_STEPS; step++) {
        const chunk = await fetchChunk(url, headers, offset, PROBE_BYTES);
        if (!chunk) return last;
        if (!total) total = chunk.total;
        if (!total) return last;
        const pts = firstVideoPts(chunk.buffer);
        if (pts == null) return last;
        last = { offset, pts, total };
        const delta = target - pts;
        if (Math.abs(delta) <= TOLERANCE_S) return last;
        const rate = bytesPerSec();
        if (!rate) return last;
        const next = Math.max(0, Math.min(total - PACKET, Math.round(offset + delta * rate)));
        if (next === offset) return last;
        offset = next;
    }
    return last;
}

function headTotal(url, headers) {
    return new Promise((resolve) => {
        let req;
        try {
            req = transport(url).request(url, { method: 'HEAD', headers: Object.assign({}, headers || {}), timeout: REQUEST_TIMEOUT_MS }, (res) => {
                res.resume();
                resolve(parseTotal(res.headers['content-range'], res.headers['content-length']));
            });
        } catch (_) {
            return resolve(0);
        }
        req.on('timeout', () => { try { req.destroy(); } catch (_) {} resolve(0); });
        req.on('error', () => resolve(0));
        req.end();
    });
}

// Lector continuo con reconexion exacta en el byte donde se corto. Mantiene un
// colchon de lectura por delante de ffmpeg: asi un hipo del CDN no deja al
// reproductor sin datos, porque el desfase ya esta cubierto en memoria.
class RangeFeed {
    constructor(opts) {
        this.url = opts.url;
        this.headers = opts.headers || {};
        this.total = Number(opts.total) || 0;
        this.pos = Math.max(0, Number(opts.offset) || 0);
        this.maxAhead = Number(opts.maxAhead) || 8 * 1024 * 1024;
        this.stopped = false;
        this.req = null;
        this.failures = 0;
        this.queue = [];
        this.queued = 0;
        this.dest = null;
        this.waitingDrain = false;
        this.pausedRes = null;
        this.onDone = null;
    }

    drainQueue() {
        if (this.stopped || !this.dest) return;
        while (this.queue.length) {
            const chunk = this.queue.shift();
            this.queued -= chunk.length;
            let ok = true;
            try { ok = this.dest.write(chunk); } catch (_) { return this.finish(new Error('pipe-cerrado')); }
            if (!ok) {
                this.waitingDrain = true;
                break;
            }
        }
        // El socket se reanuda solo cuando el colchon ya se consumio a medias.
        if (this.pausedRes && this.queued <= this.maxAhead / 2) {
            const res = this.pausedRes;
            this.pausedRes = null;
            try { res.resume(); } catch (_) {}
        }
    }

    push(chunk) {
        this.queue.push(chunk);
        this.queued += chunk.length;
        if (!this.waitingDrain) this.drainQueue();
        if (!this.pausedRes && this.queued >= this.maxAhead && this.activeRes) {
            this.pausedRes = this.activeRes;
            try { this.activeRes.pause(); } catch (_) {}
        }
    }

    finish(err) {
        if (this.stopped) return;
        this.stopped = true;
        this.queue.length = 0;
        this.queued = 0;
        try { if (this.req) this.req.destroy(); } catch (_) {}
        if (this.onDone) this.onDone(err || null);
    }

    pump(dest, onDone) {
        this.dest = dest;
        this.onDone = onDone;
        dest.on('drain', () => { this.waitingDrain = false; this.drainQueue(); });

        const retry = (err) => {
            if (this.stopped) return;
            this.failures++;
            if (this.failures > MAX_RECONNECTS) return this.finish(err);
            setTimeout(attempt, Math.min(1500, RECONNECT_DELAY_MS * this.failures));
        };

        const attempt = () => {
            if (this.stopped) return;
            let req;
            try {
                req = transport(this.url).get(this.url, {
                    headers: buildHeaders(this.headers, this.pos),
                    timeout: REQUEST_TIMEOUT_MS
                });
            } catch (e) {
                return retry(e);
            }
            this.req = req;

            req.on('response', (res) => {
                if (this.stopped) { res.resume(); return; }
                if (res.statusCode === 416) {
                    res.resume();
                    return this.finish(null);
                }
                if (this.pos > 0 && res.statusCode === 200) {
                    // Range ignorado: reanudar por bytes no es posible, que el
                    // reproductor reintente en vez de servir el archivo repetido.
                    res.resume();
                    return this.finish(new Error('range-ignorado'));
                }
                if (res.statusCode !== 200 && res.statusCode !== 206) {
                    res.resume();
                    return retry(new Error('http-' + res.statusCode));
                }
                if (!this.total) this.total = parseTotal(res.headers['content-range'], res.headers['content-length']);
                this.activeRes = res;

                res.on('data', (c) => {
                    if (this.stopped) { try { req.destroy(); } catch (_) {} return; }
                    this.pos += c.length;
                    this.failures = 0;
                    this.push(c);
                });

                const ended = () => {
                    if (this.stopped) return;
                    this.activeRes = null;
                    if (this.total && this.pos >= this.total) return this.finish(null);
                    retry(new Error('corte'));
                };
                res.on('end', ended);
                res.on('aborted', ended);
                res.on('error', ended);
            });

            req.on('timeout', () => { try { req.destroy(new Error('timeout')); } catch (_) {} });
            req.on('error', (err) => retry(err));
        };

        attempt();
    }

    stop() {
        this.stopped = true;
        this.queue.length = 0;
        this.queued = 0;
        try { if (this.req) this.req.destroy(); } catch (_) {}
    }
}

module.exports = { locate, headTotal, RangeFeed };
