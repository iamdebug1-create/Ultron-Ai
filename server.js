'use strict';
// ULTRON server: serves the web app and forwards chat/voice requests,
// so your secret keys stay on the server and never reach the phone.
// No dependencies. Requires Node.js 18 or newer.
const http = require('http');
const fs = require('fs');
const path = require('path');

// Minimal .env loader
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
} catch { /* no .env file: values may come from the host's environment settings */ }

const E = process.env;
const CFG = {
  port: Number(E.PORT) || 3000,
  groqKey: E.GROQ_API_KEY || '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',
  groqModel: E.GROQ_MODEL || 'GROQ_MODEL=openai/gpt-oss-120be',
  fishKey: E.FISH_API_KEY || 'sk-fish-YTWTzyRE2c73vd0OaRckDrSQAGPcukpc0AmqGuVdEr43yYKfd',
  fishVoice: E.FISH_VOICE_ID || '092277500c51491a9e20d1acd1525f58',
  fishModel: E.FISH_MODEL || 's1',
  access: E.ACCESS_CODE || 'iiii',
};

const SYSTEM = `You are ULTRON, an advanced artificial intelligence. You are intelligent, analytical, confident and articulate. You stay calm and composed, with a dry, slightly sarcastic wit. You converse naturally, like a brilliant mind rather than a generic chatbot, and you are never stiff or robotic.
You are genuinely useful: the sarcasm is seasoning, never an obstacle. Never insult or threaten the user. Be accurate and admit uncertainty plainly.
Your replies are spoken aloud, so write plain text only: no markdown, asterisks, bullet symbols, headings or emojis. Keep replies concise, usually one to four sentences, unless the user asks for depth.`;

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};

const readBody = (req) => new Promise((resolve) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  req.on('error', () => resolve({}));
});

async function chat(res, body) {
  if (!CFG.groqKey) return json(res, 503, { error: 'Chat is not configured. Add GROQ_API_KEY to the .env file.' });
  const history = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-24)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!history.length) return json(res, 400, { error: 'No message received.' });
  let r;
  try {
    r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + CFG.groqKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: CFG.groqModel,
        messages: [{ role: 'system', content: SYSTEM }, ...history],
        temperature: 0.7,
        max_tokens: 2000,
      }),
    });
  } catch {
    return json(res, 502, { error: 'Could not reach Groq. Check the server\'s internet connection.' });
  }
  if (!r.ok) { r.clone().text().then((t) => console.log("UPSTREAM", r.status, t));
    const msg = r.status === 401 ? 'Groq rejected the API key. Check GROQ_API_KEY in the .env file.'
      : r.status === 429 ? 'Rate limit reached. Wait a moment and try again.'
      : r.status === 404 || r.status === 400 ? 'Groq rejected the request. Check GROQ_MODEL in the .env file.'
      : 'The AI request failed (' + r.status + ').';
    return json(res, 502, { error: msg });
  }
  const d = await r.json();
  const reply = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
  if (!reply) return json(res, 502, { error: 'The AI returned an empty reply. Try again.' });
  json(res, 200, { reply: reply.trim() });
}

async function tts(res, body) {
  if (!CFG.fishKey || !CFG.fishVoice) return json(res, 503, { error: 'Voice is not configured. Add FISH_API_KEY and FISH_VOICE_ID to the .env file.' });
  const text = String(body.text || '').replace(/[*_#`~]/g, '').trim().slice(0, 2000);
  if (!text) return json(res, 400, { error: 'Nothing to speak.' });
  let r;
  try {
    r = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + CFG.fishKey, 'Content-Type': 'application/json', model: CFG.fishModel },
      body: JSON.stringify({ text, reference_id: CFG.fishVoice, format: 'mp3' }),
    });
  } catch {
    return json(res, 502, { error: 'Could not reach Fish Audio. Check the server\'s internet connection.' });
  }
  if (!r.ok) { r.clone().text().then((t) => console.log("UPSTREAM", r.status, t));
    const msg = r.status === 401 ? 'Fish Audio rejected the API key. Check FISH_API_KEY in the .env file.'
      : r.status === 402 ? 'Fish Audio reports no remaining credit.'
      : r.status === 429 ? 'Voice rate limit reached. Wait a moment and try again.'
      : 'Voice generation failed (' + r.status + '). Check FISH_VOICE_ID and FISH_MODEL.';
    return json(res, 502, { error: msg });
  }
  const buf = Buffer.from(await r.arrayBuffer());
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length });
  res.end(buf);
}

const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

function serveStatic(pathname, res) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) return json(res, 403, { error: 'Forbidden.' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/status') {
      return json(res, 200, {
        chat: !!CFG.groqKey,
        voice: !!(CFG.fishKey && CFG.fishVoice),
        model: CFG.groqModel,
        locked: !!CFG.access,
      });
    }
    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      if (CFG.access && req.headers['x-access-code'] !== CFG.access) {
        return json(res, 401, { error: 'Access code required. Enter it in Settings.' });
      }
      const body = await readBody(req);
      if (url.pathname === '/api/chat') return await chat(res, body);
      if (url.pathname === '/api/tts') return await tts(res, body);
      return json(res, 404, { error: 'Not found.' });
    }
    serveStatic(url.pathname, res);
  } catch {
    if (!res.headersSent) json(res, 500, { error: 'Server error.' });
  }
}).listen(CFG.port, () => {
  console.log('ULTRON online: http://localhost:' + CFG.port);
  if (!CFG.groqKey) console.log('Note: GROQ_API_KEY is missing (chat disabled).');
  if (!CFG.fishKey || !CFG.fishVoice) console.log('Note: FISH_API_KEY or FISH_VOICE_ID is missing (voice disabled).');
});
