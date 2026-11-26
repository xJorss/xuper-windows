'use strict';

const http = require('http');
const url = require('url');
const path = require('path');
const fs = require('fs');
const magis = require('./magis');
const proxy = require('./proxy');
const relay = require('./ffmpeg-relay');

const PORT = 8910;
const HOST = '127.0.0.1';
const APP_DIR = path.resolve(__dirname, '../app');

// Guardar nuestro PID para que el lanzador apague SOLO este servidor (no otros node.exe del usuario).
try { fs.writeFileSync(path.join(__dirname, 'server.pid'), String(process.pid)); } catch (_) {}
process.on('exit', () => { try { fs.unlinkSync(path.join(__dirname, 'server.pid')); } catch (_) {} });

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.mp4': 'video/mp4',
    '.ts': 'video/mp2t',
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.srt': 'text/plain; charset=utf-8',
    '.vtt': 'text/vtt; charset=utf-8'
};

const liveAllChannelsCache = {};
const LIVE_ALL_CACHE_TTL = 15 * 60 * 1000; // 15 minutos en memoria

function sendJson(res, statusCode, obj) {
    const json = JSON.stringify(obj);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(json),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Cache-Control': 'no-cache, no-store'
    });
    res.end(json);
}

function serveStatic(req, res, pathname) {
    let safePath = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[\/\\])+/, '');
    if (safePath === '/' || safePath === '\\' || safePath === '') {
        safePath = '/index.html';
    }

    const filePath = path.join(APP_DIR, safePath);

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            return res.end('File Not Found');
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': stats.size,
            'Access-Control-Allow-Origin': '*'
        });

        fs.createReadStream(filePath).pipe(res);
    });
}

// Start proxy first
proxy.start((err, proxyPort) => {
    if (err) {
        console.error('[server] Error iniciando proxy:', err);
    } else {
        console.log(`[server] Proxy local activo en puerto ${proxyPort}`);
    }

    const server = http.createServer((req, res) => {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Headers': '*',
                'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
            });
            return res.end();
        }

        const parsedUrl = url.parse(req.url, true);
        const pathname = parsedUrl.pathname || '/';
        const query = parsedUrl.query || {};

        // Favicon for window and taskbar
        if (pathname === '/favicon.ico') {
            const icoPath = path.join(APP_DIR, 'images/icon.ico');
            return fs.readFile(icoPath, (err, data) => {
                if (err) {
                    res.writeHead(404);
                    return res.end();
                }
                res.writeHead(200, {
                    'Content-Type': 'image/x-icon',
                    'Content-Length': data.length,
                    'Cache-Control': 'public, max-age=86400'
                });
                res.end(data);
            });
        }

        // API endpoints
        if (pathname === '/ping') {
            return sendJson(res, 200, {
                returnValue: true,
                service: 'com.webosflux.xuptertv.fidelity.service',
                version: '1.6.10',
                proxyPort: proxy.port(),
                relayAvailable: relay.available(),
                relayPort: relay.port(),
                platform: 'windows'
            });
        }

        if (pathname === '/keepAlive' || pathname === '/heartbeat') {
            return sendJson(res, 200, {
                returnValue: true,
                alive: true,
                proxyPort: proxy.port(),
                timestamp: Date.now()
            });
        }

        if (pathname === '/prewarm') {
            return magis.ensureSession((err, session) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, { returnValue: true, sn: session.sn, userId: session.userId });
            });
        }

        if (pathname === '/home') {
            const root = query.root || 'movies';
            return magis.home(root, (err, data) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, Object.assign({ returnValue: true }, data));
            });
        }

        if (pathname === '/search') {
            const val = query.value || '';
            return magis.search(val, (err, data) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, Object.assign({ returnValue: true }, data));
            });
        }

        if (pathname === '/detail') {
            const contentId = query.contentId;
            if (!contentId) return sendJson(res, 400, { returnValue: false, errorText: 'contentId requerido' });
            return magis.detail(contentId, (err, data) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, Object.assign({ returnValue: true }, data));
            });
        }

        if (pathname === '/liveChannels') {
            const columnId = query.columnId;
            const cacheKey = columnId || 'default';
            const pageNum = parseInt(query.pageNum, 10) || 1;
            const pageSize = parseInt(query.pageSize, 10) || 50;
            const isAll = query.all === '1' || query.all === 'true';

            const cached = liveAllChannelsCache[cacheKey];
            if (cached && (Date.now() - cached.at < LIVE_ALL_CACHE_TTL)) {
                const total = cached.channels.length;
                if (isAll) {
                    return sendJson(res, 200, {
                        returnValue: true,
                        channels: cached.channels,
                        total: total,
                        cached: true
                    });
                }
                const start = (pageNum - 1) * pageSize;
                const slice = cached.channels.slice(start, start + pageSize);
                return sendJson(res, 200, {
                    returnValue: true,
                    channels: slice,
                    total: total,
                    pageNum: pageNum,
                    hasMore: start + pageSize < total,
                    cached: true
                });
            }

            if (isAll) {
                const allChannels = [];
                function fetchPage(p) {
                    magis.getLiveChannels(columnId, p, 50, (err, chs, hasMore) => {
                        if (err && !allChannels.length) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                        if (chs && chs.length) allChannels.push(...chs);
                        if (hasMore && p < 25) {
                            fetchPage(p + 1);
                        } else {
                            liveAllChannelsCache[cacheKey] = {
                                at: Date.now(),
                                channels: allChannels
                            };
                            sendJson(res, 200, {
                                returnValue: true,
                                channels: allChannels,
                                total: allChannels.length
                            });
                        }
                    });
                }
                return fetchPage(1);
            }

            // Llamada directa y rápida a la página solicitada (300ms)
            return magis.getLiveChannels(columnId, pageNum, pageSize, (err, channels, hasMore) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, {
                    returnValue: true,
                    channels: channels || [],
                    pageNum: pageNum,
                    hasMore: !!hasMore
                });

                // Si es la página 1, precargar silenciosamente en caché las páginas 1 a 15
                if (pageNum === 1 && !liveAllChannelsCache[cacheKey]) {
                    const bgList = channels ? [...channels] : [];
                    let bgP = 2;
                    function fetchBg() {
                        if (bgP > 15) {
                            liveAllChannelsCache[cacheKey] = { at: Date.now(), channels: bgList };
                            return;
                        }
                        magis.getLiveChannels(columnId, bgP, 50, (bErr, bChs, bMore) => {
                            if (!bErr && bChs && bChs.length) bgList.push(...bChs);
                            if (bMore && bgP < 15) {
                                bgP++;
                                fetchBg();
                            } else {
                                liveAllChannelsCache[cacheKey] = { at: Date.now(), channels: bgList };
                            }
                        });
                    }
                    setTimeout(fetchBg, 200);
                }
            });
        }

        if (pathname === '/proxySubtitle') {
            const subUrl = query.url;
            if (!subUrl) return sendJson(res, 400, { returnValue: false, errorText: 'url requerida' });
            const client = subUrl.startsWith('https://') ? require('https') : require('http');
            return client.get(subUrl, (subRes) => {
                res.writeHead(200, {
                    'Content-Type': 'text/plain; charset=utf-8',
                    'Access-Control-Allow-Origin': '*'
                });
                subRes.pipe(res);
            }).on('error', (err) => {
                res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
                res.end('');
            });
        }

        if (pathname === '/liveCategories') {
            return magis.getLiveCategories((err, categories) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, { returnValue: true, categories: categories || [] });
            });
        }

        if (pathname === '/fetchM3u') {
            const m3uUrl = query.url;
            if (!m3uUrl) return sendJson(res, 400, { returnValue: false, errorText: 'url requerida' });
            return magis.fetchM3u(m3uUrl, (err, channels) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, { returnValue: true, channels: channels || [] });
            });
        }

        if (pathname === '/radios') {
            const localRadios = path.join(APP_DIR, 'data/radios.json');
            if (fs.existsSync(localRadios)) {
                try {
                    const st = JSON.parse(fs.readFileSync(localRadios, 'utf8'));
                    return sendJson(res, 200, { returnValue: true, stations: st });
                } catch(_) {}
            }
            return magis.fetchM3u('https://raw.githubusercontent.com/AlonDrilich/radio-playlists/main/countries/pe.m3u', (err, st) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                sendJson(res, 200, { returnValue: true, stations: st || [] });
            });
        }

        if (pathname === '/resolveLive') {
            if (query.streamUrl) {
                return sendJson(res, 200, {
                    returnValue: true,
                    url: query.streamUrl,
                    proxyPath: query.streamUrl,
                    isHls: true
                });
            }

            const channelCode = query.channelCode;
            if (!channelCode) return sendJson(res, 400, { returnValue: false, errorText: 'channelCode requerido' });

            return magis.resolveLive(channelCode, (err, stream) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });
                if (relay.available()) {
                    stream.proxyPath = relay.registerLive(stream);
                    stream.isRelay = true;
                    stream.isHls = false;
                } else {
                    const token = proxy.add(stream.url, stream.headers, 0);
                    stream.proxyPath = proxy.baseUrl() + '/media/' + token + '/stream.m3u8';
                    stream.isHls = true;
                }
                sendJson(res, 200, Object.assign({ returnValue: true }, stream));
            });
        }

        if (pathname === '/resolve' || pathname === '/resolveSmooth') {
            const contentId = query.contentId;
            const seriesId = query.seriesContentId || '';
            const trackIndex = parseInt(query.trackIndex, 10) || 0;

            if (!contentId) return sendJson(res, 400, { returnValue: false, errorText: 'contentId requerido' });

            return magis.resolve(contentId, seriesId, { trackIndex }, (err, stream) => {
                if (err) return sendJson(res, 500, { returnValue: false, errorText: err.message });

                const isHevc = /hevc|h\.?265/i.test(stream.codec || '') || /hevc|h\.?265/i.test(stream.mime || '');
                const isTs = stream.mime !== 'video/mp4' || (stream.url && stream.url.indexOf('.ts') !== -1);

                // Si relay esta disponible, siempre remuxear TS/HEVC a MP4 fragmentado limpio
                if (relay.available() && (isTs || isHevc)) {
                    const relayUrl = relay.register(stream, {
                        hevc: isHevc,
                        audio: Number(query.audioTrack) || 0
                    });
                    console.log('[server] VOD enrutado vía FFmpeg Relay MP4:', relayUrl);
                    stream.proxyPath = relayUrl;
                    stream.mime = 'video/mp4';
                    stream.isRelay = true;
                    stream.isHls = false;
                    return sendJson(res, 200, Object.assign({ returnValue: true }, stream));
                }

                // Fallback a virtual HLS si no hay relay
                const token = proxy.add(stream.url, stream.headers, stream.duration);
                const ext = isTs ? 'm3u8' : 'mp4';
                stream.proxyPath = proxy.baseUrl() + '/media/' + token + '/stream.' + ext;
                stream.isHls = isTs;
                sendJson(res, 200, Object.assign({ returnValue: true }, stream));
            });
        }

        if (pathname === '/abortMedia') {
            try { relay.stop(); } catch (e) {}
            try { proxy.killActiveStreams(); } catch (e) {}
            return sendJson(res, 200, { returnValue: true });
        }

        // Static files fallback
        serveStatic(req, res, pathname);
    });

    server.listen(PORT, HOST, () => {
        console.log(`[server] XuperTV para Windows listo en: http://${HOST}:${PORT}`);
        // Precalentar sesion y catalogo en vivo en segundo plano
        setTimeout(() => {
            ['featured', 'movies', 'series', 'anime', 'kids', 'free'].forEach(root => {
                magis.home(root, () => {});
            });
        }, 50);

        // Auto-actualizar semillas de sesión cada 4 horas desde GitHub
        setInterval(() => {
            const https = require('https');
            https.get('https://raw.githubusercontent.com/xuper-plugin/kino-plugin-xuper/seeds/seeds.json', { timeout: 10000 }, (res) => {
                if (res.statusCode !== 200) return;
                let d = '';
                res.on('data', c => d += c);
                res.on('end', () => {
                    try {
                        const list = JSON.parse(d);
                        if (Array.isArray(list) && list.length > 50) {
                            fs.writeFileSync(path.join(__dirname, 'seeds.json'), d, 'utf8');
                            console.log('[server] Semillas de sesión actualizadas automáticamente (' + list.length + ')');
                        }
                    } catch (_) {}
                });
            }).on('error', () => {});
        }, 4 * 60 * 60 * 1000);
    });
});
