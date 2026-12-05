const { createServer } = require('node:http');

createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/') {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ service: 'detour-smoke', status: 'ok' }));
}).listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
