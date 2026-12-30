const http = require('http');
const https = require('https');

const TARGET_HOST = process.env.TARGET_HOST || 'gateway-test.losandes.pe';
const TARGET_PORT = parseInt(process.env.TARGET_PORT || '443', 10);
const cliPorts = process.argv.slice(2).map((p) => parseInt(p, 10)).filter((p) => !isNaN(p));
const PORTS = cliPorts.length > 0 ? cliPorts : [8082];
const BIND_HOST = process.env.BIND_HOST || '0.0.0.0';
const TIMEOUT_MS = 60000;

function resolveOutboundAddress(bindHost) {
    if (
        !bindHost ||
        bindHost === '0.0.0.0' ||
        bindHost === '::' ||
        bindHost === '::1' ||
        bindHost.startsWith('127.')
    ) {
        return undefined;
    }
    return bindHost;
}

const OUTBOUND_LOCAL_ADDRESS = resolveOutboundAddress(BIND_HOST);
const ESCAPED_TARGET_HOST = TARGET_HOST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TARGET_ORIGIN_REGEX = new RegExp(`https?:\\/\\/${ESCAPED_TARGET_HOST}(?::${TARGET_PORT})?`, 'gi');
const COOKIE_DOMAIN_REGEX = new RegExp(`domain=${ESCAPED_TARGET_HOST};?`, 'gi');

function requestHandler(clientReq, clientRes) {
    const startTime = Date.now();
    const clientIp = clientReq.socket.remoteAddress
        ? clientReq.socket.remoteAddress.replace(/^.*:/, '')
        : 'desconocida';
    const hostHeader = clientReq.headers.host || 'localhost';

    const forwardHeaders = { ...clientReq.headers };
    forwardHeaders['x-forwarded-for'] = clientReq.headers['x-forwarded-for']
        ? `${clientReq.headers['x-forwarded-for']}, ${clientIp}`
        : clientIp;
    forwardHeaders['x-forwarded-host'] = hostHeader;
    forwardHeaders['x-forwarded-proto'] = 'http';
    forwardHeaders['host'] = TARGET_PORT === 443 ? TARGET_HOST : `${TARGET_HOST}:${TARGET_PORT}`;

    const options = {
        hostname: TARGET_HOST,
        port: TARGET_PORT,
        servername: TARGET_HOST,
        path: clientReq.url,
        method: clientReq.method,
        headers: forwardHeaders,
        timeout: TIMEOUT_MS,
        ...(OUTBOUND_LOCAL_ADDRESS ? { localAddress: OUTBOUND_LOCAL_ADDRESS } : {}),
    };

    const proxyReq = https.request(options, (targetRes) => {
        const resHeaders = { ...targetRes.headers };

        if (resHeaders['location']) {
            resHeaders['location'] = resHeaders['location'].replace(
                TARGET_ORIGIN_REGEX,
                `http://${hostHeader}`,
            );
        }

        if (resHeaders['set-cookie']) {
            resHeaders['set-cookie'] = resHeaders['set-cookie'].map((cookie) =>
                cookie
                    .replace(COOKIE_DOMAIN_REGEX, '')
                    .replace(/;\s*Secure/gi, ''),
            );
        }

        clientRes.writeHead(targetRes.statusCode, resHeaders);
        targetRes.pipe(clientRes);

        const duration = Date.now() - startTime;
        console.log(
            `[${new Date().toLocaleTimeString()}] ${clientIp} -> ${clientReq.method} ${clientReq.url} [${targetRes.statusCode}] (${duration}ms)`,
        );
    });

    proxyReq.on('timeout', () => {
        console.error(
            `[${new Date().toLocaleTimeString()}] TIMEOUT: ${clientReq.method} ${clientReq.url} tras ${TIMEOUT_MS}ms`,
        );
        proxyReq.destroy();
        if (!clientRes.headersSent) {
            clientRes.writeHead(504, { 'Content-Type': 'text/plain; charset=utf-8' });
            clientRes.end(`504 Gateway Timeout: ${TARGET_HOST}:${TARGET_PORT} no respondio a tiempo.`);
        }
    });

    proxyReq.on('error', (err) => {
        console.error(`[${new Date().toLocaleTimeString()}] ERROR [${clientReq.url}]: ${err.message}`);
        if (!clientRes.headersSent) {
            clientRes.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
            clientRes.end(
                `502 Bad Gateway: no se pudo conectar con https://${TARGET_HOST}:${TARGET_PORT}/ (${err.message})`,
            );
        }
    });

    clientReq.on('aborted', () => {
        proxyReq.destroy();
    });

    clientReq.on('error', (err) => {
        console.error(`[${new Date().toLocaleTimeString()}] CLIENT ERROR [${clientReq.url}]: ${err.message}`);
        proxyReq.destroy();
    });

    clientReq.pipe(proxyReq);
}

console.log('='.repeat(65));
console.log(` REVERSE PROXY ACTIVO PARA: https://${TARGET_HOST}:${TARGET_PORT}/`);
if (OUTBOUND_LOCAL_ADDRESS) {
    console.log(` INTERFAZ DE SALIDA: ${OUTBOUND_LOCAL_ADDRESS}`);
}
console.log('='.repeat(65));

for (const port of PORTS) {
    const server = http.createServer(requestHandler);

    server.listen(port, BIND_HOST, () => {
        console.log(`[OK] Escuchando en http://${BIND_HOST}:${port}/`);
    });

    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.warn(`[Aviso] Puerto ${port} ya esta en uso por otro proceso (omitido).`);
        } else {
            console.error(`[Error] Puerto ${port}: ${err.message}`);
        }
    });
}

console.log('\nDeten el servicio desde QABase o con Ctrl + C.');
