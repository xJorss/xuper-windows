'use strict';

const http = require('http');
const https = require('https');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');
const crypto = require('crypto');
const magis = require('./magis');
const proxy = require('./proxy');
const relay = require('./ffmpeg-relay');

const PORT = 8910;
const HOST = '127.0.0.1';
const APP_DIR = path.resolve(__dirname, '../app');
const APP_ORIGIN = `http://${HOST}:${PORT}`;

// WScript.Shell.Run devuelve 0 para procesos de consola lanzados ocultos, asi que
// los lanzadores no pueden conocer el PID de este proceso: se lo dejamos escrito
// aqui y ellos lo leen para apagarnos al cerrar la ventana.
const PID_FILE = path.join(__dirname, 'server.pid');

function writePidFile() {
    try { fs.writeFileSync(PID_FILE, String(process.pid), 'utf8'); } catch (_) {}
}

function clearPidFile() {
    try {
        if (fs.existsSync(PID_FILE)) {
            const saved = parseInt(fs.readFileSync(PID_FILE, 'utf8'), 10);
            if (saved === process.pid) fs.unlinkSync(PID_FILE);
        }
    } catch (_) {}
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    try { process.on(sig, () => { clearPidFile(); process.exit(0); }); } catch (_) {}
}
process.on('exit', clearPidFile);

// Catalogo de la ultima vez que el portal respondio bien, por seccion. Si el
// portal cierra por completo, la app arranca con esto en lugar de quedarse vacia.
const CATALOG_CACHE_FILE = path.join(__dirname, 'catalog-cache.json');
const CATALOG_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function readCatalogFile() {
    try {
        if (!fs.existsSync(CATALOG_CACHE_FILE)) return null;
        const raw = fs.readFileSync(CATALOG_CACHE_FILE, 'utf8').replace(/^\uFEFF/, '');
        return JSON.parse(raw);
    } catch (_) {
        return null;
    }
}

function readCatalogCache(root) {
    const file = readCatalogFile();
    const entry = file && file.roots && file.roots[root];
    if (!entry || !entry.items || !entry.items.length) return null;
    if (Date.now() - (entry.savedAt || 0) > CATALOG_CACHE_TTL_MS) return null;
    return { root: root, items: entry.items, cached: true };
}

function writeCatalogCache(root, data) {
    if (!data || !data.items || !data.items.length) return;
    try {
        const file = readCatalogFile() || { roots: {} };
        file.roots = file.roots || {};
        file.roots[root] = { savedAt: Date.now(), items: data.items };
        const tmp = CATALOG_CACHE_FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(file), 'utf8');
        fs.renameSync(tmp, CATALOG_CACHE_FILE);
    } catch (_) { /* sin disco o permisos: se sigue sin cache */ }
}

// Busqueda sobre el catalogo guardado: el portal caido no debe dejar sin buscador.
function searchCatalogCache(value) {
    const needle = String(value || '').trim().toLowerCase();
    if (!needle) return [];
    const file = readCatalogFile();
    if (!file || !file.roots) return [];
    const seen = new Set();
    const out = [];
    for (const root of Object.keys(file.roots)) {
        const entry = file.roots[root];
        const items = (entry && entry.items) || [];
        for (const it of items) {
            if (!it || !it.id || seen.has(it.id)) continue;
            if (String(it.title || '').toLowerCase().indexOf(needle) === -1) continue;
            seen.add(it.id);
            out.push(it);
            if (out.length >= 40) return out;
        }
    }
    return out;
}

// Token efimero por arranque: protege los endpoints que cambian estado frente a
// peticiones disparadas desde cualquier pagina web abierta en el navegador.
const LOCAL_TOKEN = crypto.randomBytes(16).toString('hex');

// Sello de version para las URLs de CSS/JS: cambia en cada arranque, asi que un
// despliegue nuevo no se queda pegado en la cache del navegador.
const BUILD_STAMP = Date.now().toString(36);

// El relay comparte el token para proteger /abort.
relay.setAuthToken(LOCAL_TOKEN);

const MAX_LIVE_PAGES = 60;           // tope de paginacion del catalogo en vivo
const LIVE_PRELOAD_PAGES = 15;       // paginas precargadas en segundo plano
const MAX_PROXY_BYTES = 4 * 1024 * 1024;
const PROXY_TIMEOUT_MS = 12000;
const GZIP_MIN_BYTES = 1024;

// ---------------------------------------------------------------------------
// Registro en archivo (stdout queda oculto cuando arranca XuperTV.vbs)
// ---------------------------------------------------------------------------
const LOG_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'XuperTV');
const LOG_FILE = path.join(LOG_DIR, 'app.log');
const LOG_MAX_BYTES = 2 * 1024 * 1024;

function rotateLog() {
    try {
        const st = fs.statSync(LOG_FILE);
        if (st.size > LOG_MAX_BYTES) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    } catch (_) { /* no existe todavia */ }
}

function log() {
    const line = new Date().toISOString() + ' ' + Array.prototype.join.call(arguments, ' ');
    try { console.log(line); } catch (_) {}
    try {
        fs.mkdirSync(LOG_DIR, { recursive: true });
        rotateLog();
        fs.appendFileSync(LOG_FILE, line + '\n');
    } catch (_) { /* disco lleno o sin permisos: no es fatal */ }
}

// ---------------------------------------------------------------------------
// Utilidades HTTP
// ---------------------------------------------------------------------------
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

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml))/;

function setCors(res) {
    // Solo el propio origen de la app. Sin '*': una web cualquiera ya no puede
    // leer las respuestas de esta API local.
    res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN);
    res.setHeader('Vary', 'Origin');
}

function wantsGzip(req) {
    const ae = String(req.headers['accept-encoding'] || '');
    return /\bgzip\b/.test(ae);
}

function sendBuffer(req, res, statusCode, contentType, buffer, extraHeaders) {
    const headers = Object.assign({
        'Content-Type': contentType,
        'Cache-Control': 'no-cache, no-store'
    }, extraHeaders || {});

    setCors(res);

    const compressible = COMPRESSIBLE.test(contentType);
    if (compressible && buffer.length >= GZIP_MIN_BYTES && wantsGzip(req)) {
        zlib.gzip(buffer, (err, gz) => {
            if (err || res.headersSent) {
                if (!res.headersSent) {
                    headers['Content-Length'] = buffer.length;
                    res.writeHead(statusCode, headers);
                    res.end(buffer);
                }
                return;
            }
            headers['Content-Encoding'] = 'gzip';
            headers['Content-Length'] = gz.length;
            res.writeHead(statusCode, headers);
            res.end(gz);
        });
        return;
    }

    headers['Content-Length'] = buffer.length;
    res.writeHead(statusCode, headers);
    res.end(buffer);
}

function sendJson(req, res, statusCode, obj) {
    const json = JSON.stringify(obj);
    sendBuffer(req, res, statusCode, 'application/json; charset=utf-8', Buffer.from(json, 'utf8'));
}

function sendError(req, res, statusCode, message) {
    sendJson(req, res, statusCode, { returnValue: false, errorText: message });
}

// El portal responde portal200001 ("version detenida") cuando no esta aceptando
// conexiones: es pasajero y se resuelve reintentando. Se avisa con 503 + Retry-After
// para que la interfaz sepa que no es un fallo definitivo.
function sendPortalError(req, res, err) {
    const code = err && err.portalCode ? String(err.portalCode) : '';
    if (code === 'portal200001') {
        res.setHeader('Retry-After', '3');
        return sendJson(req, res, 503, {
            returnValue: false,
            portalCode: code,
            retry: true,
            errorText: 'el portal no esta aceptando conexiones ahora mismo'
        });
    }
    return sendError(req, res, 500, (err && err.message) || 'error del portal');
}

// ---------------------------------------------------------------------------
// Guardas de red: bloquea loopback, rangos privados y metadatos de nube.
// Sin esto /proxySubtitle y /fetchM3u servian como pivote hacia la LAN.
// ---------------------------------------------------------------------------
function isPrivateAddress(ip) {
    if (net.isIPv4(ip)) {
        const p = ip.split('.').map(Number);
        if (p[0] === 10) return true;
        if (p[0] === 127) return true;
        if (p[0] === 0) return true;
        if (p[0] === 169 && p[1] === 254) return true;            // link-local / metadatos
        if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
        if (p[0] === 192 && p[1] === 168) return true;
        if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT
        if (p[0] === 192 && p[1] === 0 && p[2] === 0) return true;
        if (p[0] >= 224) return true;                              // multicast / reservado
        return false;
    }
    if (net.isIPv6(ip)) {
        const v = ip.toLowerCase();
        if (v === '::1' || v === '::') return true;
        if (v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd')) return true;
        if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
        return false;
    }
    return true; // desconocido: se rechaza
}

// Resuelve el host y valida que el destino sea publico. cb(err, parsedUrl)
function assertPublicUrl(rawUrl, cb) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (_) {
        return cb(new Error('URL invalida'));
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return cb(new Error('solo se permiten URLs http/https'));
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(hostname)) {
        if (isPrivateAddress(hostname)) return cb(new Error('destino no permitido'));
        return cb(null, parsed);
    }
    dns.lookup(hostname, { all: true }, (err, addresses) => {
        if (err || !addresses || !addresses.length) return cb(new Error('no se pudo resolver el host'));
        for (const a of addresses) {
            if (isPrivateAddress(a.address)) return cb(new Error('destino no permitido'));
        }
        cb(null, parsed);
    });
}

function fetchLimited(parsed, res, req) {
    const client = parsed.protocol === 'https:' ? https : http;
    let finished = false;

    const finish = () => { finished = true; };

    const upstream = client.get(parsed, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Accept': '*/*'
        },
        timeout: PROXY_TIMEOUT_MS
    }, (upRes) => {
        if (finished) { upRes.destroy(); return; }
        const declared = Number(upRes.headers['content-length'] || 0);
        if (declared > MAX_PROXY_BYTES) {
            finish();
            upRes.destroy();
            return sendError(req, res, 502, 'respuesta demasiado grande');
        }

        setCors(res);
        res.writeHead(upRes.statusCode || 200, {
            'Content-Type': upRes.headers['content-type'] || 'text/plain; charset=utf-8',
            'Access-Control-Allow-Origin': APP_ORIGIN,
            'Cache-Control': 'no-cache, no-store'
        });

        let total = 0;
        upRes.on('data', (chunk) => {
            total += chunk.length;
            if (total > MAX_PROXY_BYTES) {
                finish();
                upRes.destroy();
                res.destroy();
                return;
            }
            res.write(chunk);
        });
        upRes.on('end', () => { if (!finished) { finish(); res.end(); } });
        upRes.on('error', () => { if (!finished) { finish(); res.destroy(); } });
    });

    upstream.on('timeout', () => {
        finish();
        upstream.destroy();
        if (!res.headersSent) sendError(req, res, 504, 'el origen no respondio a tiempo');
        else res.destroy();
    });
    upstream.on('error', (err) => {
        if (finished) return;
        finish();
        if (!res.headersSent) sendError(req, res, 502, 'no se pudo contactar el origen');
        else res.destroy();
    });
    res.on('close', () => { finish(); try { upstream.destroy(); } catch (_) {} });
}

// ---------------------------------------------------------------------------
// Archivos estaticos
// ---------------------------------------------------------------------------
// El HTML, el CSS y el JS son texto que cambia con cada version: se sirven con
// no-cache para que una actualizacion se vea al recargar, no una hora despues.
// Imagenes y fuentes si se pueden quedar en cache.
const NO_CACHE_EXT = new Set(['.html', '.css', '.js', '.json', '.webmanifest']);

function assetCacheControl(ext) {
    return NO_CACHE_EXT.has(ext) ? 'no-cache' : 'public, max-age=3600';
}

function serveStatic(req, res, pathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch (_) {
        return sendError(req, res, 400, 'ruta malformada');
    }

    if (decoded === '/' || decoded === '\\' || decoded === '') decoded = '/index.html';

    // path.resolve + comprobacion de prefijo: el unico metodo robusto.
    const filePath = path.resolve(APP_DIR, '.' + decoded);
    if (filePath !== APP_DIR && !filePath.startsWith(APP_DIR + path.sep)) {
        return sendError(req, res, 403, 'acceso denegado');
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            return sendBuffer(req, res, 404, 'text/plain; charset=utf-8', Buffer.from('File Not Found'));
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        // El token viaja incrustado en el HTML: nunca se sirve el archivo crudo.
        // El sello de version cambia en cada arranque del servidor y viaja en las
        // URLs de CSS/JS: asi una actualizacion no se queda una hora en la cache
        // del navegador con los estilos viejos.
        if (ext === '.html') {
            return fs.readFile(filePath, 'utf8', (readErr, html) => {
                if (readErr) {
                    return sendBuffer(req, res, 500, 'text/plain; charset=utf-8', Buffer.from('Read Error'));
                }
                const out = html
                    .split('__XUPER_TOKEN__').join(LOCAL_TOKEN)
                    .split('__XUPER_BUILD__').join(BUILD_STAMP);
                sendBuffer(req, res, 200, contentType, Buffer.from(out, 'utf8'));
            });
        }

        if (COMPRESSIBLE.test(contentType) && stats.size >= GZIP_MIN_BYTES && wantsGzip(req)) {
            return fs.readFile(filePath, (readErr, data) => {
                if (readErr) {
                    return sendBuffer(req, res, 500, 'text/plain; charset=utf-8', Buffer.from('Read Error'));
                }
                zlib.gzip(data, (gzErr, gz) => {
                    if (gzErr) {
                        return sendBuffer(req, res, 200, contentType, data, { 'Cache-Control': assetCacheControl(ext) });
                    }
                    setCors(res);
                    res.writeHead(200, {
                        'Content-Type': contentType,
                        'Content-Encoding': 'gzip',
                        'Content-Length': gz.length,
                        'Cache-Control': assetCacheControl(ext)
                    });
                    res.end(gz);
                });
            });
        }

        setCors(res);
        res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': stats.size,
            'Cache-Control': assetCacheControl(ext)
        });
        const stream = fs.createReadStream(filePath);
        stream.on('error', () => { try { res.destroy(); } catch (_) {} });
        stream.pipe(res);
    });
}

// ---------------------------------------------------------------------------
// Cache de canales en vivo
// ---------------------------------------------------------------------------
const liveAllChannelsCache = {};
const LIVE_ALL_CACHE_TTL = 15 * 60 * 1000;

function tokenOk(req, query) {
    const provided = req.headers['x-xuper-token'] || (query && query.token) || '';
    const a = Buffer.from(String(provided));
    const b = Buffer.from(LOCAL_TOKEN);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Proxy y relay arrancan primero
// ---------------------------------------------------------------------------
proxy.start((err, proxyPort) => {
    if (err) log('[server] Error iniciando proxy:', err.message);
    else log(`[server] Proxy local activo en puerto ${proxyPort}`);

    const server = http.createServer((req, res) => {
        try {
            handleRequest(req, res);
        } catch (e) {
            log('[server] Excepcion no controlada en peticion:', e && e.stack || e);
            if (!res.headersSent) sendError(req, res, 500, 'error interno');
            else { try { res.destroy(); } catch (_) {} }
        }
    });

    server.on('clientError', (err, socket) => {
        // Un cliente que manda basura no debe tumbar el proceso.
        try {
            if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
            else socket.destroy();
        } catch (_) { try { socket.destroy(); } catch (__) {} }
    });

    server.requestTimeout = 60000;
    server.headersTimeout = 30000;
    server.keepAliveTimeout = 15000;

    function handleRequest(req, res) {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                'Access-Control-Allow-Origin': APP_ORIGIN,
                'Access-Control-Allow-Headers': 'Content-Type, X-Xuper-Token',
                'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                'Vary': 'Origin'
            });
            return res.end();
        }

        // URL API estandar (url.parse esta deprecado y no normaliza igual).
        let parsedUrl;
        try {
            parsedUrl = new URL(req.url, APP_ORIGIN);
        } catch (_) {
            return sendError(req, res, 400, 'URL invalida');
        }
        const pathname = parsedUrl.pathname || '/';
        const query = {};
        parsedUrl.searchParams.forEach((v, k) => { query[k] = v; });

        if (pathname === '/favicon.ico') {
            const icoPath = path.join(APP_DIR, 'images/icon.ico');
            return fs.readFile(icoPath, (err, data) => {
                if (err) return sendBuffer(req, res, 404, 'text/plain; charset=utf-8', Buffer.from(''));
                sendBuffer(req, res, 200, 'image/x-icon', data, { 'Cache-Control': 'public, max-age=86400' });
            });
        }

        if (pathname === '/ping') {
            return sendJson(req, res, 200, {
                returnValue: true,
                service: 'com.webosflux.xuptertv.fidelity.service',
                version: '1.6.15',
                proxyPort: proxy.port(),
                relayAvailable: relay.available(),
                relayPort: relay.port(),
                platform: 'windows'
            });
        }

        if (pathname === '/keepAlive' || pathname === '/heartbeat') {
            return sendJson(req, res, 200, {
                returnValue: true,
                alive: true,
                proxyPort: proxy.port(),
                timestamp: Date.now()
            });
        }

        if (pathname === '/prewarm') {
            if (!tokenOk(req, query)) return sendError(req, res, 403, 'token requerido');
            return magis.ensureSession((e, session) => {
                if (e) return sendPortalError(req, res, e);
                // No se expone sn ni userId: no aportan nada al cliente.
                sendJson(req, res, 200, { returnValue: true, ready: !!session.ready });
            });
        }

        if (pathname === '/home') {
            const root = query.root || 'movies';
            return magis.home(root, (e, data) => {
                if (e) {
                    // El portal a veces cierra del todo (portal200001 en ola): el
                    // catalogo guardado del ultimo arranque bueno mantiene la app
                    // usable en vez de dejar la pantalla en blanco.
                    const stale = readCatalogCache(root);
                    if (stale) {
                        return sendJson(req, res, 200, Object.assign({ returnValue: true, stale: true }, stale));
                    }
                    return sendPortalError(req, res, e);
                }
                writeCatalogCache(root, data);
                sendJson(req, res, 200, Object.assign({ returnValue: true }, data));
            });
        }

        if (pathname === '/search') {
            const val = query.value || '';
            return magis.search(val, (e, data) => {
                if (e) {
                    // Mismo criterio que /home: sin portal se busca en el catalogo
                    // guardado, para que el buscador no muera durante una caida.
                    const items = searchCatalogCache(val);
                    if (items.length) {
                        return sendJson(req, res, 200, { returnValue: true, items: items, cached: true });
                    }
                    return sendPortalError(req, res, e);
                }
                sendJson(req, res, 200, Object.assign({ returnValue: true }, data));
            });
        }

        if (pathname === '/detail') {
            const contentId = query.contentId;
            if (!contentId) return sendError(req, res, 400, 'contentId requerido');
            return magis.detail(contentId, (e, data) => {
                if (e) return sendPortalError(req, res, e);
                sendJson(req, res, 200, Object.assign({ returnValue: true }, data));
            });
        }

        if (pathname === '/liveChannels') {
            const columnId = query.columnId;
            const cacheKey = columnId || 'default';
            const pageNum = parseInt(query.pageNum, 10) || 1;
            const pageSize = Math.min(parseInt(query.pageSize, 10) || 50, 200);
            const isAll = query.all === '1' || query.all === 'true';

            const cached = liveAllChannelsCache[cacheKey];
            if (cached && (Date.now() - cached.at < LIVE_ALL_CACHE_TTL)) {
                const total = cached.channels.length;
                if (isAll) {
                    return sendJson(req, res, 200, {
                        returnValue: true, channels: cached.channels, total: total, cached: true
                    });
                }
                const start = (pageNum - 1) * pageSize;
                const slice = cached.channels.slice(start, start + pageSize);
                return sendJson(req, res, 200, {
                    returnValue: true, channels: slice, total: total,
                    pageNum: pageNum, hasMore: start + pageSize < total, cached: true
                });
            }

            if (isAll) {
                const allChannels = [];
                let truncated = false;
                function fetchPage(p) {
                    magis.getLiveChannels(columnId, p, 50, (e, chs, hasMore) => {
                        if (e && !allChannels.length) return sendError(req, res, 500, e.message);
                        if (chs && chs.length) allChannels.push.apply(allChannels, chs);
                        if (hasMore && p < MAX_LIVE_PAGES) {
                            return fetchPage(p + 1);
                        }
                        if (hasMore) {
                            truncated = true;
                            log('[server] liveChannels truncado en la pagina', p, '(tope', MAX_LIVE_PAGES + ')');
                        }
                        liveAllChannelsCache[cacheKey] = { at: Date.now(), channels: allChannels };
                        sendJson(req, res, 200, {
                            returnValue: true, channels: allChannels,
                            total: allChannels.length, truncated: truncated
                        });
                    });
                }
                return fetchPage(1);
            }

            return magis.getLiveChannels(columnId, pageNum, pageSize, (e, channels, hasMore) => {
                if (e) return sendPortalError(req, res, e);
                sendJson(req, res, 200, {
                    returnValue: true, channels: channels || [],
                    pageNum: pageNum, hasMore: !!hasMore
                });

                if (pageNum === 1 && !liveAllChannelsCache[cacheKey]) {
                    const bgList = channels ? channels.slice() : [];
                    let bgP = 2;
                    function fetchBg() {
                        if (bgP > LIVE_PRELOAD_PAGES) {
                            liveAllChannelsCache[cacheKey] = { at: Date.now(), channels: bgList };
                            return;
                        }
                        magis.getLiveChannels(columnId, bgP, 50, (bErr, bChs, bMore) => {
                            if (!bErr && bChs && bChs.length) bgList.push.apply(bgList, bChs);
                            if (bMore && bgP < LIVE_PRELOAD_PAGES) {
                                bgP++;
                                return fetchBg();
                            }
                            liveAllChannelsCache[cacheKey] = { at: Date.now(), channels: bgList };
                        });
                    }
                    setTimeout(fetchBg, 200);
                }
            });
        }

        if (pathname === '/proxySubtitle') {
            const subUrl = query.url;
            if (!subUrl) return sendError(req, res, 400, 'url requerida');
            return assertPublicUrl(subUrl, (e, parsed) => {
                if (e) return sendError(req, res, 403, e.message);
                fetchLimited(parsed, res, req);
            });
        }

        if (pathname === '/liveCategories') {
            return magis.getLiveCategories((e, categories) => {
                if (e) return sendPortalError(req, res, e);
                sendJson(req, res, 200, { returnValue: true, categories: categories || [] });
            });
        }

        if (pathname === '/fetchM3u') {
            const m3uUrl = query.url;
            if (!m3uUrl) return sendError(req, res, 400, 'url requerida');
            return assertPublicUrl(m3uUrl, (e) => {
                if (e) return sendError(req, res, 403, e.message);
                magis.fetchM3u(m3uUrl, (e2, channels) => {
                    if (e2) return sendError(req, res, 500, e2.message);
                    sendJson(req, res, 200, { returnValue: true, channels: channels || [] });
                });
            });
        }

        if (pathname === '/radios') {
            const localRadios = path.join(APP_DIR, 'data/radios.json');
            if (fs.existsSync(localRadios)) {
                try {
                    const st = JSON.parse(fs.readFileSync(localRadios, 'utf8'));
                    return sendJson(req, res, 200, { returnValue: true, stations: st });
                } catch (_) {}
            }
            return magis.fetchM3u('https://raw.githubusercontent.com/AlonDrilich/radio-playlists/main/countries/pe.m3u', (e, st) => {
                if (e) return sendPortalError(req, res, e);
                sendJson(req, res, 200, { returnValue: true, stations: st || [] });
            });
        }

        if (pathname === '/resolveLive') {
            if (query.streamUrl) {
                return sendJson(req, res, 200, {
                    returnValue: true,
                    url: query.streamUrl,
                    proxyPath: query.streamUrl,
                    isHls: true
                });
            }

            const channelCode = query.channelCode;
            if (!channelCode) return sendError(req, res, 400, 'channelCode requerido');

            return magis.resolveLive(channelCode, (e, stream) => {
                if (e) return sendPortalError(req, res, e);
                if (relay.available()) {
                    stream.proxyPath = relay.registerLive(stream);
                    stream.isRelay = true;
                    stream.isHls = false;
                } else {
                    const token = proxy.add(stream.url, stream.headers, 0);
                    stream.proxyPath = proxy.baseUrl() + '/media/' + token + '/stream.m3u8';
                    stream.isHls = true;
                }
                sendJson(req, res, 200, Object.assign({ returnValue: true }, stream));
            });
        }

        if (pathname === '/resolve' || pathname === '/resolveSmooth') {
            const contentId = query.contentId;
            const seriesId = query.seriesContentId || '';
            const trackIndex = parseInt(query.trackIndex, 10) || 0;

            if (!contentId) return sendError(req, res, 400, 'contentId requerido');

            return magis.resolve(contentId, seriesId, { trackIndex }, (e, stream) => {
                if (e) return sendPortalError(req, res, e);

                const isHevc = /hevc|h\.?265/i.test(stream.codec || '') || /hevc|h\.?265/i.test(stream.mime || '');
                const isTs = stream.mime !== 'video/mp4' || (stream.url && stream.url.indexOf('.ts') !== -1);

                if (relay.available() && (isTs || isHevc)) {
                    const relayUrl = relay.register(stream, {
                        hevc: isHevc,
                        audio: Number(query.audioTrack) || 0
                    });
                    log('[server] VOD enrutado via FFmpeg Relay MP4:', relayUrl);
                    stream.proxyPath = relayUrl;
                    stream.mime = 'video/mp4';
                    stream.isRelay = true;
                    stream.isHls = false;
                    return sendJson(req, res, 200, Object.assign({ returnValue: true }, stream));
                }

                const token = proxy.add(stream.url, stream.headers, stream.duration);
                const ext = isTs ? 'm3u8' : 'mp4';
                stream.proxyPath = proxy.baseUrl() + '/media/' + token + '/stream.' + ext;
                stream.isHls = isTs;
                sendJson(req, res, 200, Object.assign({ returnValue: true }, stream));
            });
        }

        if (pathname === '/abortMedia') {
            if (!tokenOk(req, query)) return sendError(req, res, 403, 'token requerido');
            try { relay.stopAll(); } catch (_) {}
            try { proxy.killActiveStreams(); } catch (_) {}
            return sendJson(req, res, 200, { returnValue: true });
        }

        serveStatic(req, res, pathname);
    }

    server.on('error', (e) => {
        log('[server] Error del servidor:', e.message);
        // Sin el puerto no hay app: se apaga el proceso. Antes quedaba vivo como
        // zombi (proxy y relay ya estaban escuchando) y cada arranque dejaba uno mas.
        if (e && e.code === 'EADDRINUSE') {
            log('[server] El puerto ' + PORT + ' ya esta ocupado por otra instancia. Saliendo.');
            process.exit(1);
        }
    });

    server.listen(PORT, HOST, () => {
        writePidFile();
        log(`[server] XuperTV para Windows listo en: ${APP_ORIGIN}`);

        // El precalentado arranca con retraso a proposito: el portal serializa las
        // peticiones (450 ms entre llamadas), asi que lanzar seis raices al instante
        // encolaba la primera peticion real del usuario detras de ellas.
        setTimeout(() => {
            ['featured', 'movies', 'series', 'anime', 'kids', 'free'].forEach(root => {
                magis.home(root, () => {});
            });
        }, 4000);

        // La descarga automatica de semillas desde un repositorio de terceros se
        // elimino: era una via de inyeccion de sesiones ajenas. magis.mintSession()
        // crea y renueva la sesion propia, que es lo unico que hace falta.
    });
});

// ---------------------------------------------------------------------------
// Red de seguridad: nada de esto debe matar la app
// ---------------------------------------------------------------------------
process.on('uncaughtException', (err) => {
    log('[fatal] Excepcion no capturada:', err && err.stack || err);
});

process.on('unhandledRejection', (reason) => {
    log('[fatal] Promesa rechazada sin manejar:', reason && reason.stack || reason);
});
