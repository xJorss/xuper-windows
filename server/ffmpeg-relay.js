'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const urlmod = require('url');
const { spawn } = require('child_process');

const FFMPEG = path.resolve(__dirname, '../runtime/ffmpeg.exe');
const HOST = '127.0.0.1';
const PORT = 8787;

const sessions = {};
let current = null;

function log(...args) {
    console.log('[relay]', ...args);
}

function stopCurrent() {
    if (current) {
        try { current.ff.kill('SIGKILL'); } catch (e) {}
        current = null;
    }
}

function splitHeaders(headers) {
    let ua = null;
    const rest = [];
    Object.keys(headers || {}).forEach(k => {
        if (k.toLowerCase() === 'user-agent') {
            ua = headers[k];
        } else {
            rest.push(`${k}: ${headers[k]}\r\n`);
        }
    });
    return { ua, rest: rest.join('') };
}

function register(stream, opts = {}) {
    const token = crypto.randomBytes(8).toString('hex');
    sessions[token] = {
        url: stream.url,
        headers: stream.headers || {},
        audio: opts.audio || 0,
        hevc: !!opts.hevc,
        isLive: false
    };
    return `http://${HOST}:${PORT}/s/${token}.mp4`;
}

function registerLive(stream) {
    const token = crypto.randomBytes(8).toString('hex');
    sessions[token] = {
        url: stream.url,
        headers: stream.headers || {},
        isLive: true
    };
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

    if (startTime > 0) {
        args.push('-ss', String(startTime));
    }

    args.push(
        '-i', session.url,
        '-map', '0:v:0',
        '-map', `0:a:${audioTrack}?`
    );

    // Si es HEVC/H.265, transcodificar a H.264 para que Windows Edge muestre el video sin pantalla negra
    if (session.hevc) {
        args.push(
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-tune', 'zerolatency',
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
    const parsed = urlmod.parse(req.url, true);

    if (req.method === 'OPTIONS') {
        res.writeHead(200, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': '*'
        });
        return res.end();
    }

    if (parsed.pathname === '/info' || (parsed.pathname && parsed.pathname.endsWith('/info'))) {
        const dur = (current && current.duration) || 0;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ duration: dur }));
    }

    if (parsed.pathname === '/abort' || parsed.pathname === '/media/abort') {
        stopCurrent();
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        return res.end('aborted');
    }

    const match = /^\/(?:s|live)\/([0-9a-f]+)\.mp4$/.exec(parsed.pathname || '');
    const session = match && sessions[match[1]];

    if (!session) {
        res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
        return res.end();
    }

    if (req.method === 'HEAD') {
        res.writeHead(200, {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'none',
            'Access-Control-Allow-Origin': '*'
        });
        return res.end();
    }

    const startTime = Math.max(0, Number(parsed.query.start) || 0);
    const audioTrack = Number(parsed.query.a != null ? parsed.query.a : session.audio) || 0;

    stopCurrent();

    const ff = spawn(FFMPEG, buildArgs(session, startTime, audioTrack), {
        stdio: ['ignore', 'pipe', 'pipe']
    });

    current = { ff };
    let headerSent = false;

    ff.on('error', err => {
        log('Error lanzando ffmpeg:', err.message);
        if (!headerSent) {
            res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
            headerSent = true;
        }
        res.end();
    });

    ff.stderr.on('data', d => {
        const s = d.toString().trim();
        const m = s.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
        if (m) {
            const sec = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
            session.duration = Math.round(sec);
            current.duration = session.duration;
            log('Duracion detectada por FFmpeg:', session.duration, 'segundos');
        }
        if (s && !s.includes('frame=')) log('ffmpeg:', s);
    });

    ff.stdout.on('data', chunk => {
        if (!headerSent) {
            res.writeHead(200, {
                'Content-Type': 'video/mp4',
                'Accept-Ranges': 'none',
                'Cache-Control': 'no-cache',
                Connection: 'close',
                'Access-Control-Allow-Origin': '*'
            });
            headerSent = true;
        }
        if (!res.write(chunk)) {
            ff.stdout.pause();
            res.once('drain', () => ff.stdout.resume());
        }
    });

    ff.on('close', code => {
        if (current && current.ff === ff) current = null;
        if (!headerSent) {
            res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
            headerSent = true;
        }
        res.end();
    });

    res.on('close', () => {
        try { ff.kill('SIGKILL'); } catch (e) {}
    });
});

server.on('error', err => {
    log('Error servidor relay:', err.message);
});

server.listen(PORT, HOST, () => {
    log(`Relay FFmpeg activo en ${HOST}:${PORT}`);
});

module.exports = {
    currentDuration: () => (current && current.duration) || 0,
    register,
    registerLive,
    stop: stopCurrent,
    available: () => {
        try {
            return fs.existsSync(FFMPEG);
        } catch (e) {
            return false;
        }
    },
    path: () => FFMPEG,
    port: () => PORT
};
