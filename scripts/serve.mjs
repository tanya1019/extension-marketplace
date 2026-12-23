// Serves site/ on http://localhost:4400 for testing. Like GitHub Pages, it allows requests from
// other websites (CORS).
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, join, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const site = fileURLToPath(new URL('../site', import.meta.url));
const port = Number(process.env.PORT ?? 4400);
const types = {'.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript'};

createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Cache-Control', 'no-cache');
  try {
    const path = join(site, decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    if (!path.startsWith(site + sep) || !(await stat(path)).isFile()) {
      throw new Error('not found');
    }
    response.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream');
    createReadStream(path).pipe(response);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(port, 'localhost', () => {
  console.log(`Marketplace: http://localhost:${port}/index.json`);
});
