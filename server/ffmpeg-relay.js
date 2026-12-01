'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { locate, headTotal, RangeFeed } = require('./range-source');

const FFMPEG = path.resolve(__dirname, '../runtime/ffmpeg.exe');
const HOST = '127.0.0.1';
const PORT = 8787;
const APP_ORIGIN = 'http://127.0.0.1:8910';

const SESSION_TTL_MS = 30 * 60 * 1000;  // una sesion sin uso se descarta
const MAX_SESSIONS = 50;                 // tope de memoria del mapa
const MAX_CONCURRENT = 3;                // ffmpeg simultaneos (una pestaña por stream)
const LIVE_THREADS = '2';                // el transcode en vivo no debe comerse el CPU

// El origen (CDN del portal) a veces tarda o se queda mudo a mitad de stream. Sin
// estos dos topes el navegador se queda girando para siempre sin saber que fallo.
const START_TIMEOUT_MS = 20 * 1000;      // por intento: ffmpeg mudo, se reintenta
const SEEK_ATTEMPT_TIMEOUT_MS = 30 * 1000; // idem al reanudar (descarta hasta el punto)
const START_BUDGET_MS = 45 * 1000;       // total de todos los intentos antes de rendirse
const SEEK_START_BUDGET_MS = 75 * 1000;  // idem cuando se reanuda
const STALL_TIMEOUT_MS = 30 * 1000;      // stream ya abierto sin datos: se corta
const PRE_ROLL_S = 12;                   // colchon antes del punto pedido (GOP completo)

// token -> { url, headers, audio, hevc, isLive, at, duration, proc }
const sessions = new Map();
let lastToken = null;
let authToken = null;
// Solo se sirve video si el relay realmente tomo el puerto: otra instancia puede
// tenerlo y entonces las URLs que entregamos apuntarian a sesiones que no existen.
let listening = false;

function log() {
    try { console.log('[relay]', ...arguments); } catch (_) {}
}

function setAuthToken(t) { authToken = t; }

function checkToken(req, query) {
    if (!authToken) return true; // sin token configurado no se bloquea (uso interno)
    const provided = req.headers['x-xuper-token'] || (query && query.t) || '';
    const a = Buffer.from(String(provided));
    const b = Buffer.from(String(authToken));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function purge() {
    const now = Date.now();
    for (const [token, s] of sessions) {
        if (now - s.at > SESSION_TTL_MS) {
            stopSession(token);
            sessions.delete(token);
        }
    }
    while (sessions.size > MAX_SESSIONS) {
        const oldest = sessions.keys().next().value;
        stopSession(oldest);
        sessions.delete(oldest);
    }
}

function stopSession(token) {
    const s = sessions.get(token);
    if (!s) return;
    if (s.proc) {
        try { s.proc.kill('SIGKILL'); } catch (_) {}
        s.proc = null;
    }
}

function stopAll() {
    for (const token of sessions.keys()) stopSession(token);
}

function runningCount() {
    let n = 0;
    for (const s of sessions.values()) if (s.proc) n++;
    return n;
}

// Si se abre un cuarto stream, se corta el mas viejo: el usuario nunca se queda
// con un ffmpeg huerfano ni con el video de otro congelado.
function evictOldestRunning() {
    if (runningCount() < MAX_CONCURRENT) return;
    let oldestToken = null;
    let oldestAt = Infinity;
    for (const [token, s] of sessions) {
        if (s.proc && s.at < oldestAt) { oldestAt = s.at; oldestToken = token; }
    }
    if (oldestToken) stopSession(oldestToken);
}

function splitHeaders(headers) {
    let ua = null;
    const rest = [];
    Object.keys(headers || {}).forEach(k => {
        if (k.toLowerCase() === 'user-agent') ua = headers[k];
        else rest.push(`${k}: ${headers[k]}\r\n`);
    });
    return { ua, rest: rest.join('') };
}

function createSession(stream, opts) {
    const token = crypto.randomBytes(8).toString('hex');
    sessions.set(token, {
        url: stream.url,
        headers: stream.headers || {},
        audio: opts.audio || 0,
        hevc: !!opts.hevc,
        isLive: !!opts.isLive,
        at: Date.now(),
        // Duracion ya conocida por el portal: sirve de referencia para traducir
        // segundos a bytes sin tener que sondear el archivo otra vez.
        duration: Number(stream.duration) || 0,
        totalLength: 0,
        proc: null
    });
    lastToken = token;
    purge();
    return token;
}

function register(stream, opts = {}) {
    const token = createSession(stream, opts);
    return `http://${HOST}:${PORT}/s/${token}.mp4`;
}

function registerLive(stream) {
    const token = createSession(stream, { isLive: true });
    return `http://${HOST}:${PORT}/live/${token}.mp4`;
}

function buildArgs(session, startTime, audioTrack, opts) {
    const o = opts || {};
    const { ua, rest } = splitHeaders(session.headers);
    const args = [
        '-hide_banner',
        '-loglevel', 'info',
        '-nostdin',
        '-probesize', '2M',
        '-analyzeduration', '2M'
    ];

    if (o.pipeInput) {
        // Entrada por tuberia desde el lector Range: el salto por bytes ya dejo
        // el flujo casi en el punto pedido y solo queda descartar la diferencia.
        args.push('-f', 'mpegts', '-i', 'pipe:0');
        if (o.trim > 0.35) args.push('-ss', o.trim.toFixed(3));
    } else {
        if (/^https?:\/\//i.test(session.url)) {
            args.push('-rw_timeout', session.isLive ? '10000000' : '15000000');
            // El CDN corta conexiones idle y a veces devuelve un 5xx pasajero: ffmpeg
            // reconecta solo en vez de morir y dejar al reproductor sin video.
            args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '4');
            if (ua) args.push('-user_agent', ua);
            if (rest) args.push('-headers', rest);
        }

        if (session.isLive) {
            args.push(
                '-i', session.url,
                '-map', '0:v:0',
                '-map', '0:a:0?',
                '-c:v', 'libx264',
                '-preset', 'ultrafast',
                '-tune', 'zerolatency',
                '-threads', LIVE_THREADS,
                '-crf', '23',
                '-pix_fmt', 'yuv420p',
                '-c:a', 'aac',
                '-b:a', '128k',
                '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
                '-f', 'mp4',
                'pipe:1'
            );
            return args;
        }

        // Plan B cuando el CDN no acepta salto por bytes: pedir el stream desde el
        // principio y descartar hasta el punto. Cuesta ~1 s por minuto de pelicula,
        // asi que solo sirve para saltos cortos (el salto por bytes cubre el resto).
        if (startTime > 0) {
            args.push('-i', session.url, '-ss', String(startTime));
        } else {
            args.push('-i', session.url);
        }
    }

    args.push('-map', '0:v:0', '-map', `0:a:${audioTrack}?`);

    if (session.hevc) {
        args.push(
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-tune', 'zerolatency',
            '-threads', LIVE_THREADS,
            '-crf', '22',
            '-pix_fmt', 'yuv420p'
        );
    } else {
        args.push('-c:v', 'copy');
    }

    args.push(
        '-c:a', 'copy',
        '-bsf:a', 'aac_adtstoasc',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        '-f', 'mp4',
        'pipe:1'
    );

    return args;
}

const server = http.createServer((req, res) => {
    let parsed;
    try {
        const u = new URL(req.url, APP_ORIGIN);
        const query = {};
        u.searchParams.forEach((v, k) => { query[k] = v; });
        parsed = { pathname: u.pathname, query: query };
    } catch (_) {
        res.writeHead(400, { 'Access-Control-Allow-Origin': APP_ORIGIN });
        return res.end();
    }
    const cors = {
        'Access-Control-Allow-Origin': APP_ORIGIN,
        'Vary': 'Origin'
    };

    if (req.method === 'OPTIONS') {
        res.writeHead(204, Object.assign({
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'X-Xuper-Token'
        }, cors));
        return res.end();
    }

    if (parsed.pathname === '/info' || (parsed.pathname && parsed.pathname.endsWith('/info'))) {
        const token = parsed.query.t;
        const s = (token && sessions.get(token)) || (lastToken && sessions.get(lastToken)) || null;
        res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
        return res.end(JSON.stringify({ duration: (s && s.duration) || 0 }));
    }

    if (parsed.pathname === '/abort' || parsed.pathname === '/media/abort') {
        if (!checkToken(req, parsed.query)) {
            res.writeHead(403, Object.assign({ 'Content-Type': 'text/plain' }, cors));
            return res.end('forbidden');
        }
        stopAll();
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain' }, cors));
        return res.end('aborted');
    }

    const match = /^\/(?:s|live)\/([0-9a-f]+)\.mp4$/.exec(parsed.pathname || '');
    const session = match && sessions.get(match[1]);

    if (!session) {
        res.writeHead(404, cors);
        return res.end();
    }

    if (req.method === 'HEAD') {
        res.writeHead(200, Object.assign({
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'none'
        }, cors));
        return res.end();
    }

    const token = match[1];
    const startTime = Math.max(0, Number(parsed.query.start) || 0);
    const audioTrack = Number(parsed.query.a != null ? parsed.query.a : session.audio) || 0;

    // Se corta solo ESTE stream, no el de las demas sesiones.
    stopSession(token);
    evictOldestRunning();

    session.at = Date.now();

    let headerSent = false;
    let closed = false;
    let lastDataAt = Date.now();
    let ff = null;
    let feed = null;
    let rangeInfo = null;
    let rangeMode = startTime > 0;
    let rangeMisses = 0;
    let pipeFailures = 0;
    let attempt = 0;
    const MAX_START_ATTEMPTS = 5;
    const startedAt = Date.now();
    let startWatchdog = null;
    let retryScheduled = false;

    function budgetLeft() {
        const budget = startTime > 0 ? SEEK_START_BUDGET_MS : START_BUDGET_MS;
        return budget - (Date.now() - startedAt);
    }

    // Con el video ya en marcha, si el origen se queda mudo se corta la respuesta: el
    // navegador dispara 'stalled'/'error' y el reproductor reanuda donde iba.
    const stallWatchdog = setInterval(() => {
        if (closed || !headerSent || !ff) return;
        if (Date.now() - lastDataAt > STALL_TIMEOUT_MS) {
            log('stream mudo durante ' + (STALL_TIMEOUT_MS / 1000) + 's, se corta para que el reproductor reanude');
            try { ff.kill('SIGKILL'); } catch (_) {}
            try { res.end(); } catch (_) {}
        }
    }, 5000);

    function cleanup() {
        closed = true;
        if (startWatchdog) clearTimeout(startWatchdog);
        clearInterval(stallWatchdog);
        if (feed) {
            try { feed.stop(); } catch (_) {}
            feed = null;
        }
        if (ff && session.proc === ff) session.proc = null;
    }

    // Cierra la respuesta con un estado claro cuando ffmpeg nunca llego a entregar
    // video: sin esto el reproductor se queda girando para siempre.
    function fail(status, message) {
        if (closed || headerSent) return;
        headerSent = true;
        try {
            res.writeHead(status, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, cors));
        } catch (_) {}
        try { res.end(message || ''); } catch (_) {}
    }

    function retryLater() {
        if (retryScheduled) return;
        const wait = 600 * attempt;
        if (budgetLeft() - wait <= 0) {
            log('sin presupuesto para otro intento de arranque');
            return fail(504, 'el origen no respondio');
        }
        retryScheduled = true;
        setTimeout(() => {
            retryScheduled = false;
            if (!closed && !headerSent) startAttempt();
        }, wait);
    }

    // Un intento de arranque completo: si el salto por bytes no se pudo preparar
    // (fallo pasajero del CDN), se reintenta esa lectura corta antes de rendirse
    // al camino secuencial, que para saltos largos tarda mas de un minuto.
    async function startAttempt() {
        if (rangeMode && !rangeInfo) {
            // La lectura de ubicacion es corta (1-2 s): si el CDN falla una vez se
            // reintenta antes de gastar 30 s en el camino secuencial.
            for (let i = 0; i < 2 && !rangeInfo && !closed; i++) {
                log('preparando salto por bytes (start=' + startTime + ')');
                rangeInfo = await prepareRange();
            }
            if (!rangeInfo) {
                rangeMisses++;
                if (rangeMisses >= 2) {
                    rangeMode = false;
                    log('salto por bytes no disponible; se usa el camino secuencial');
                }
            }
        }
        if (closed || headerSent) return;
        launch();
    }

    // Duracion del VOD: hace falta para traducir segundos a bytes. Se lee del
    // encabezado con un ffmpeg que se corta apenas aparece la linea Duration.
    function probeDuration(attempts) {
        return new Promise((resolve) => {
            const tries = attempts || 2;
            const runOnce = (left) => {
                const { ua, rest } = splitHeaders(session.headers);
                const args = ['-hide_banner', '-loglevel', 'info', '-nostdin', '-probesize', '2M', '-analyzeduration', '2M', '-rw_timeout', '8000000'];
                if (ua) args.push('-user_agent', ua);
                if (rest) args.push('-headers', rest);
                args.push('-i', session.url, '-t', '0', '-f', 'null', '-');
                let done = false;
                let proc;
                try {
                    proc = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
                } catch (_) {
                    return resolve(0);
                }
                const finish = (v) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    try { proc.kill('SIGKILL'); } catch (_) {}
                    if (!v && left > 1) return setTimeout(() => runOnce(left - 1), 300);
                    resolve(v);
                };
                const timer = setTimeout(() => finish(0), 8000);
                proc.stderr.on('data', (d) => {
                    const m = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(d.toString());
                    if (!m) return;
                    const sec = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
                    session.duration = Math.round(sec);
                    finish(session.duration);
                });
                proc.on('error', () => finish(0));
                proc.on('close', () => finish(session.duration || 0));
            };
            runOnce(tries);
        });
    }

    // Salto por bytes: ubica el byte donde cae el segundo pedido y el PTS real de
    // ese punto, para alimentar a ffmpeg por tuberia en vez de obligarlo a
    // descargar la pelicula desde el principio. Devuelve null si el CDN no
    // responde a Range y entonces se usa el camino secuencial de siempre.
    async function prepareRange() {
        if (session.isLive || startTime <= 0 || !/^https?:\/\//i.test(session.url)) return null;
        try {
            const duration = session.duration || await probeDuration();
            if (!duration) { log('salto por bytes: sin duracion'); return null; }
            const total = session.totalLength || await headTotal(session.url, session.headers);
            if (!total) { log('salto por bytes: el CDN no informo el tamano'); return null; }
            // Pre-roll: se busca un poco antes del punto pedido para que el
            // decodificador tenga un GOP completo y no se salte los primeros
            // segundos por arrancar en medio de un grupo de imagenes.
            const preRoll = Math.min(PRE_ROLL_S, startTime);
            const found = await locate({
                url: session.url,
                headers: session.headers,
                duration: duration,
                total: total,
                target: startTime - preRoll
            });
            if (!found) { log('salto por bytes: no se pudo ubicar el punto'); return null; }
            session.totalLength = found.total || total;
            const trim = startTime - found.pts;
            log('salto por bytes: ' + startTime + 's -> byte ' + found.offset + ' (pts ' + found.pts.toFixed(1) + 's)');
            return { offset: found.offset, total: session.totalLength, trim: trim > 0 ? trim : 0 };
        } catch (err) {
            log('salto por bytes no disponible:', err.message);
            return null;
        }
    }

    // El CDN del portal tira ECONNRESET al abrir la conexion de forma pasajera (un
    // ~10-20% de los titulos): se reintenta el arranque completo antes de rendirse.
    function launch() {
        attempt++;
        const pipeInput = !!(rangeInfo && rangeInfo.offset >= 0);
        const proc = spawn(FFMPEG, buildArgs(session, startTime, audioTrack, pipeInput ? { pipeInput: true, trim: rangeInfo.trim } : null), {
            stdio: [pipeInput ? 'pipe' : 'ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        ff = proc;
        session.proc = proc;
        lastDataAt = Date.now();

        if (pipeInput) {
            // El lector Range reabre la conexion exactamente donde se corto, asi
            // que un corte del CDN a mitad de pelicula no congela el video.
            proc.stdin.on('error', () => {});
            const f = new RangeFeed({
                url: session.url,
                headers: session.headers,
                total: rangeInfo.total,
                offset: rangeInfo.offset
            });
            feed = f;
            f.pump(proc.stdin, (err) => {
                if (err) log('lector range termino:', err.message);
                try { proc.stdin.end(); } catch (_) {}
            });
        }

        if (startWatchdog) clearTimeout(startWatchdog);
        // El reloj es por intento: un intento que se queda mudo se mata y se
        // reintenta, en vez de gastar el presupuesto entero en uno solo. Reanudar
        // tarda mas (ffmpeg descarta hasta el punto pedido), asi que ese caso tiene
        // su propio tope.
        const attemptTimeout = pipeInput ? 20 * 1000 : (startTime > 0 ? SEEK_ATTEMPT_TIMEOUT_MS : START_TIMEOUT_MS);
        startWatchdog = setTimeout(() => {
            if (closed || headerSent) return;
            log('ffmpeg no entrego datos en ' + (attemptTimeout / 1000) + 's (intento ' + attempt + '/' + MAX_START_ATTEMPTS + ')');
            try { proc.kill('SIGKILL'); } catch (_) {}
            if (attempt < MAX_START_ATTEMPTS && budgetLeft() > 0) {
                // El punto ubicado sigue siendo valido: en el primer fallo se
                // reintenta con el mismo y solo despues se vuelve a calcular.
                if (pipeInput) pipeFailures++;
                if (pipeFailures >= 2) rangeInfo = null;
                return retryLater();
            }
            fail(504, 'el origen no respondio');
        }, Math.min(attemptTimeout, Math.max(1000, budgetLeft())));

        proc.on('error', (err) => {
            log('Error lanzando ffmpeg:', err.message);
            if (!headerSent && attempt < MAX_START_ATTEMPTS) return retryLater();
            fail(500, 'no se pudo lanzar ffmpeg');
        });

        proc.stderr.on('data', (d) => {
            const s = d.toString().trim();
            const m = s.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
            if (m) {
                const sec = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
                session.duration = Math.round(sec);
                log('Duracion detectada:', session.duration, 'segundos');
            }
            if (s && !s.includes('frame=')) log('ffmpeg:', s);
        });

        proc.stdout.on('data', (chunk) => {
            lastDataAt = Date.now();
            // El reloj de parada (o el cierre del cliente) puede haber cerrado la
            // respuesta mientras ffmpeg aun tenia datos en el pipe: escribir ahi
            // lanzaba ERR_STREAM_WRITE_AFTER_END y tumbaba el relay entero.
            if (closed || res.writableEnded || res.destroyed) {
                try { proc.stdout.pause(); } catch (_) {}
                return;
            }
            if (!headerSent) {
                res.writeHead(200, Object.assign({
                    'Content-Type': 'video/mp4',
                    'Accept-Ranges': 'none',
                    'Cache-Control': 'no-cache',
                    'Connection': 'close'
                }, cors));
                headerSent = true;
            }
            try {
                if (!res.write(chunk)) {
                    proc.stdout.pause();
                    res.once('drain', () => proc.stdout.resume());
                }
            } catch (_) {
                cleanup();
                try { proc.kill('SIGKILL'); } catch (_) {}
            }
        });

        proc.on('close', (code) => {
            if (closed) return;
            if (!headerSent) {
                if (attempt < MAX_START_ATTEMPTS && budgetLeft() > 0) {
                    log('ffmpeg salio con codigo', code, 'sin video; nuevo intento ' + attempt + '/' + MAX_START_ATTEMPTS);
                    if (pipeInput) pipeFailures++;
                    if (pipeFailures >= 2) rangeInfo = null;
                    return retryLater();
                }
                log('ffmpeg salio con codigo', code, 'sin entregar video');
                return fail(502, 'el origen no respondio');
            }
            if (code !== 0) log('ffmpeg salio con codigo', code, 'a mitad del stream');
            cleanup();
            try { res.end(); } catch (_) {}
        });
    }

    res.on('close', () => {
        cleanup();
        try { if (ff) ff.kill('SIGKILL'); } catch (_) {}
    });

    // El salto por bytes se calcula en el primer intento y se reutiliza; si el
    // arranque falla se vuelve a preparar antes de caer al camino secuencial.
    startAttempt();
});

server.on('error', (err) => {
    listening = false;
    log('Error servidor relay:', err.message);
});

server.listen(PORT, HOST, () => {
    listening = true;
    log(`Relay FFmpeg activo en ${HOST}:${PORT}`);
});

// Purga periodica: sesiones viejas fuera aunque nadie pida nada.
setInterval(purge, 60 * 1000).unref();

module.exports = {
    currentDuration: () => {
        const s = lastToken && sessions.get(lastToken);
        return (s && s.duration) || 0;
    },
    register,
    registerLive,
    stop: stopAll,
    stopAll,
    setAuthToken,
    available: () => {
        try { return listening && fs.existsSync(FFMPEG); } catch (_) { return false; }
    },
    path: () => FFMPEG,
    port: () => PORT
};
