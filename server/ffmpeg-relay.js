'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const FFMPEG = path.resolve(__dirname, '../runtime/ffmpeg.exe');
const HOST = '127.0.0.1';
const PORT = 8787;
const APP_ORIGIN = 'http://127.0.0.1:8910';

const SESSION_TTL_MS = 30 * 60 * 1000;  // una sesion sin uso se descarta
const MAX_SESSIONS = 50;                 // tope de memoria del mapa
const MAX_CONCURRENT = 3;                // ffmpeg simultaneos (una pestaña por stream)
const LIVE_THREADS = '2';                // el transcode en vivo no debe comerse el CPU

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
        duration: 0,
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

function buildArgs(session, startTime, audioTrack) {
    const { ua, rest } = splitHeaders(session.headers);
    const args = [
        '-hide_banner',
        '-loglevel', 'info',
        '-nostdin',
        '-probesize', '2M',
        '-analyzeduration', '2M'
    ];

    if (/^https?:\/\//i.test(session.url)) {
        args.push('-rw_timeout', session.isLive ? '10000000' : '15000000');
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

    if (startTime > 0) args.push('-ss', String(startTime));

    args.push('-i', session.url, '-map', '0:v:0', '-map', `0:a:${audioTrack}?`);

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
    const ff = spawn(FFMPEG, buildArgs(session, startTime, audioTrack), {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
    });
    session.proc = ff;

    let headerSent = false;

    ff.on('error', (err) => {
        log('Error lanzando ffmpeg:', err.message);
        if (!headerSent) {
            res.writeHead(500, cors);
            headerSent = true;
        }
        res.end();
    });

    ff.stderr.on('data', (d) => {
        const s = d.toString().trim();
        const m = s.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
        if (m) {
            const sec = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
            session.duration = Math.round(sec);
            log('Duracion detectada:', session.duration, 'segundos');
        }
        if (s && !s.includes('frame=')) log('ffmpeg:', s);
    });

    ff.stdout.on('data', (chunk) => {
        if (!headerSent) {
            res.writeHead(200, Object.assign({
                'Content-Type': 'video/mp4',
                'Accept-Ranges': 'none',
                'Cache-Control': 'no-cache',
                'Connection': 'close'
            }, cors));
            headerSent = true;
        }
        if (!res.write(chunk)) {
            ff.stdout.pause();
            res.once('drain', () => ff.stdout.resume());
        }
    });

    ff.on('close', () => {
        if (session.proc === ff) session.proc = null;
        if (!headerSent) {
            res.writeHead(502, cors);
            headerSent = true;
        }
        res.end();
    });

    res.on('close', () => {
        try { ff.kill('SIGKILL'); } catch (_) {}
        if (session.proc === ff) session.proc = null;
    });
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
