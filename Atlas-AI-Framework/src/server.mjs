import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { AtlasError, boundedInt, plainObject } from './errors.mjs';
import { createAgent } from './agent.mjs';

const respond = (res, status, data) => {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
};

function authorised(header, token) {
  if (!token) return true;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const a = Buffer.from(header.slice(7)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a,b);
}

async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
    throw new AtlasError('CONTENT_TYPE', 'Expected application/json', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16_384) throw new AtlasError('BODY_LIMIT', 'Request body too large', 413);
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AtlasError('INVALID_JSON', 'Invalid JSON request body'); }
  if (!plainObject(body) || Object.keys(body).some(k=>k!=='goal'))
    throw new AtlasError('INVALID_REQUEST', 'Expected an object with only a goal field');
  return body;
}

export function createAtlasServer({ agent = createAgent(), token = '', maxConcurrent = 4 } = {}) {
  let running = 0;
  return createServer(async (req, res) => {
    if (!authorised(req.headers.authorization, token)) return respond(res, 401, { error: { code: 'UNAUTHORISED', message: 'Bearer token required' } });
    if (req.method === 'GET' && req.url === '/health')
      return respond(res, 200, { status: 'ok', provider: agent.model.name, version: '2.0.0' });
    if (req.method === 'GET' && req.url === '/tools')
      return respond(res, 200, { tools: agent.registry.list() });
    if (req.method !== 'POST' || req.url !== '/run')
      return respond(res, 404, { error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } });
    if (running >= maxConcurrent) return respond(res, 429, { error: { code: 'BUSY', message: 'Too many concurrent runs' } });
    running++;
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const { goal } = await readBody(req);
      const result = await agent.run(goal, { signal: controller.signal });
      const status = result.status === 'timeout' ? 504
        : result.status === 'model_error' ? 502 : 200;
      respond(res, status, result);
    } catch (err) {
      const error = err instanceof AtlasError ? err : new AtlasError('INTERNAL_ERROR', 'Internal error', 500);
      respond(res, error.status, { error: { code: error.code, message: error.message } });
    } finally { running--; }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.ATLAS_HOST ?? '127.0.0.1';
  const port = boundedInt(process.env.ATLAS_PORT, 8787, 1, 65535);
  const token = process.env.ATLAS_API_TOKEN ?? '';
  if (!['127.0.0.1','localhost','::1'].includes(host) && token.length < 16)
    throw new Error('A token of at least 16 characters is required for non-loopback binding');
  const agent = createAgent();
  createAtlasServer({ agent, token }).listen(port, host, () => {
    console.log(`Atlas listening at http://${host}:${port} (${agent.model.name} mode)`);
  });
}
