'use strict';

/**
 * Prueba de humo del servidor XuperTV.
 *
 *   runtime\node.exe tools\smoke-test.js
 *
 * Levanta server.js en un puerto propio, comprueba los puntos criticos y lo
 * apaga. Sale con codigo 0 si todo pasa, 1 si algo falla.
 */

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const NODE = path.join(ROOT, 'runtime', 'node.exe');
const SERVER = path.join(ROOT, 'server', 'server.js');
const BASE = 'http://127.0.0.1:8910';

let serverProc = null;
let passed = 0;
let failed = 0;

function ok(name, detail) {
    passed++;
    console.log('  OK   ' + name + (detail ? '  (' + detail + ')' : ''));
}

function ko(name, detail) {
    failed++;
    console.log('  FALLO ' + name + (detail ? '  -> ' + detail : ''));
}

function request(rawPath, opts = {}) {
    return new Promise((resolve) => {
        const req = http.request({
            host: '127.0.0.1',
            port: 8910,
            path: rawPath,
            method: opts.method || 'GET',
            headers: opts.headers || {}
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({
                status: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks)
            }));
        });
        req.on('error', (e) => resolve({ status: 0, error: e.code || e.message, headers: {}, body: Buffer.alloc(0) }));
        req.setTimeout(40000, () => { req.destroy(); resolve({ status: 0, error: 'timeout', headers: {}, body: Buffer.alloc(0) }); });
        req.end();
    });
}

function waitForServer(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve) => {
        (function poll() {
            const req = http.get({ host: '127.0.0.1', port: 8910, path: '/ping', timeout: 1000 }, (res) => {
                res.resume();
                if (res.statusCode === 200) return resolve(true);
                retry();
            });
            req.on('error', retry);
            req.on('timeout', () => { req.destroy(); retry(); });
            function retry() {
                if (Date.now() > deadline) return resolve(false);
                setTimeout(poll, 250);
            }
        })();
    });
}

async function main() {
    console.log('\nXuperTV — prueba de humo\n');

    serverProc = spawn(NODE, [SERVER], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    serverProc.stdout.on('data', () => {});
    serverProc.stderr.on('data', (d) => process.stderr.write('[server] ' + d));

    const up = await waitForServer(45000);
    if (!up) {
        console.error('El servidor no respondio en 45 s. Abortando.');
        process.exit(1);
    }
    ok('servidor arriba', BASE);

    // 1. Ping
    let r = await request('/ping');
    if (r.status === 200 && JSON.parse(r.body).returnValue) ok('/ping responde');
    else ko('/ping', r.status + ' ' + r.error);

    // 2. Token incrustado en el HTML
    r = await request('/');
    const html = r.body.toString('utf8');
    const m = /name="xuper-token" content="([^"]+)"/.exec(html);
    if (m && m[1] && m[1] !== '__XUPER_TOKEN__') ok('token inyectado en index.html', m[1].slice(0, 8) + '...');
    else ko('token inyectado en index.html', 'placeholder sin sustituir');
    const token = m ? m[1] : '';

    // 3. CORS cerrado
    if (r.headers['access-control-allow-origin'] === 'http://127.0.0.1:8910') ok('CORS restringido al origen de la app');
    else ko('CORS restringido', 'cabecera: ' + r.headers['access-control-allow-origin']);

    // 4. URL malformada no mata el proceso (bug critico original)
    r = await request('/%ZZ');
    if (r.status === 400) ok('URL malformada devuelve 400');
    else ko('URL malformada', 'estado ' + r.status);
    r = await request('/ping');
    if (r.status === 200) ok('el servidor sigue vivo tras la URL malformada');
    else ko('el servidor sigue vivo', 'estado ' + r.status + ' ' + r.error);

    // 5. Path traversal
    r = await request('/..%5c..%5cserver%5cserver.js');
    if (r.status === 403 || r.status === 404) ok('path traversal bloqueado', 'estado ' + r.status);
    else ko('path traversal bloqueado', 'estado ' + r.status);

    // 6. SSRF contra loopback
    r = await request('/proxySubtitle?url=' + encodeURIComponent('http://127.0.0.1:8910/ping'));
    if (r.status === 403) ok('SSRF a loopback bloqueado');
    else ko('SSRF a loopback bloqueado', 'estado ' + r.status);

    // 7. SSRF contra IP privada
    r = await request('/proxySubtitle?url=' + encodeURIComponent('http://192.168.1.1/'));
    if (r.status === 403) ok('SSRF a red privada bloqueado');
    else ko('SSRF a red privada bloqueado', 'estado ' + r.status);

    // 8. Token obligatorio en /abortMedia
    r = await request('/abortMedia');
    if (r.status === 403) ok('/abortMedia sin token devuelve 403');
    else ko('/abortMedia sin token', 'estado ' + r.status);

    r = await request('/abortMedia', { headers: { 'X-Xuper-Token': token } });
    if (r.status === 200) ok('/abortMedia con token devuelve 200');
    else ko('/abortMedia con token', 'estado ' + r.status);

    // 9. gzip
    r = await request('/home?root=movies', { headers: { 'Accept-Encoding': 'gzip' } });
    if (r.status === 200 && r.headers['content-encoding'] === 'gzip') ok('respuesta JSON comprimida con gzip', r.body.length + ' bytes');
    else ko('gzip', 'encoding: ' + r.headers['content-encoding'] + ' estado ' + r.status);

    // 10. Catalogo
    r = await request('/home?root=movies');
    let items = 0;
    try { items = (JSON.parse(r.body).items || []).length; } catch (_) {}
    if (r.status === 200 && items > 0) ok('/home devuelve catalogo', items + ' items');
    else ko('/home', 'estado ' + r.status + ', items ' + items);

    // 11. Busqueda
    r = await request('/search?value=matrix');
    let results = 0;
    try { results = (JSON.parse(r.body).items || []).length; } catch (_) {}
    if (r.status === 200) ok('/search responde', results + ' resultados');
    else ko('/search', 'estado ' + r.status);

    // 12. Relay
    r = await new Promise((resolve) => {
        const req = http.get({ host: '127.0.0.1', port: 8787, path: '/info', timeout: 5000 }, (res) => {
            res.resume();
            resolve({ status: res.statusCode, cors: res.headers['access-control-allow-origin'] });
        });
        req.on('error', (e) => resolve({ status: 0, error: e.code }));
        req.on('timeout', () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
    });
    if (r.status === 200) ok('relay FFmpeg responde en 8787', 'CORS ' + r.cors);
    else ko('relay FFmpeg', r.error || ('estado ' + r.status));

    // 13. Archivos muertos eliminados
    const fs = require('fs');
    const dead = ['app/js/app.js', 'app/js/desktop-player.js', 'app/css/style.css', 'app/data/portal.js'];
    const stillThere = dead.filter((f) => fs.existsSync(path.join(ROOT, f)));
    if (!stillThere.length) ok('archivos muertos eliminados');
    else ko('archivos muertos eliminados', stillThere.join(', '));

    console.log('\n' + (failed ? 'FALLARON ' + failed + ' de ' + (passed + failed) : 'TODO OK (' + passed + ' pruebas)') + '\n');
    shutdown(failed ? 1 : 0);
}

function shutdown(code) {
    try { if (serverProc) serverProc.kill('SIGKILL'); } catch (_) {}
    setTimeout(() => process.exit(code), 500);
}

process.on('SIGINT', () => shutdown(130));
process.on('uncaughtException', (e) => { console.error(e); shutdown(1); });

main();
