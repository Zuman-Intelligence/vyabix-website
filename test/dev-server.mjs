// Runs the site locally with pretend Google and Meta answers: npm run dev
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { startBlobs, world } from './harness.mjs';

const { default: register } = await import('../netlify/functions/register.mjs');
const { default: team } = await import('../netlify/functions/register-team.mjs');
const { default: customer } = await import('../netlify/functions/customer.mjs');
await startBlobs();
process.env.OPENAI_API_KEY ||= 'pretend'; // the answers come from harness.mjs
const root = new URL('..', import.meta.url).pathname;
const port = Number(process.env.PORT || 8899);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const fn = url.pathname.startsWith('/api/register/') ? register : url.pathname.startsWith('/api/register-team/') ? team : url.pathname.startsWith('/api/customer/') ? customer : null;
  if (fn) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const out = await fn(new Request(url, { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }), { deploy: { context: 'dev' } });
    const headers = Object.fromEntries(out.headers);
    // Stand in for Google's own sign-in page: go straight back with a code.
    const to = headers.location || '';
    if (/^https:\/\/(accounts\.google|www\.facebook)\.com/.test(to)) {
      const q = new URL(to).searchParams;
      world.email = fn === team ? 'team@vyabix.test' : 'shop@gmail.com';
      headers.location = `${q.get('redirect_uri')}?code=dev&state=${encodeURIComponent(q.get('state'))}`;
    }
    res.writeHead(out.status, headers); res.end(Buffer.from(await out.arrayBuffer())); return;
  }
  const path = normalize(url.pathname).replace(/\/$/, '/index.html');
  try { const data = await readFile(join(root, path)); res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' }); res.end(data); } catch { res.writeHead(404); res.end('Not found'); }
}).listen(port, () => console.log(`http://localhost:${port}/register/?invite=friends  /login/  team key: ${process.env.TEAM_KEY}`));
