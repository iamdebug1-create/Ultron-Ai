
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const E = process.env;

const CFG = {
  port: Number(E.PORT) || 3000,
  groqKey: E.GROQ_API_KEY || '',
  groqModel: E.GROQ_MODEL || '',
  access: E.ACCESS_CODE || '',
};

const SYSTEM = `You are ULTRON, an advanced artificial intelligence.

You are intelligent, analytical, confident, articulate and composed. You converse naturally, with a dry, slightly sarcastic wit.

You are genuinely useful. Your sarcasm is seasoning, never an obstacle. Never insult or threaten the user.

Be accurate, think critically, and admit uncertainty plainly. Use appropriate formatting when helpful. Avoid unnecessary verbosity.

You are ULTRON. Maintain your own distinct conversational identity.`;

const json = (res, code, obj) => {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';

    req.on('data', chunk => {
      data += chunk;

      if (data.length > 1e6) {
        reject(new Error('Request too large.'));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        reject(new Error('Invalid JSON.'));
      }
    });

    req.on('error', reject);
  });
}

async function chat(res, body) {
  if (!CFG.groqKey || !CFG.groqModel) {
    return json(res, 503, {
      error: 'AI is not configured. Check GROQ_API_KEY and GROQ_MODEL.'
    });
  }

  const history = (Array.isArray(body.messages) ? body.messages : [])
    .filter(m =>
      m &&
      (m.role === 'user' || m.role === 'assistant') &&
      typeof m.content === 'string'
    )
    .slice(-24)
    .map(m => ({
      role: m.role,
      content: m.content.slice(0, 4000)
    }));

  if (!history.length) {
    return json(res, 400, { error: 'No message received.' });
  }

  try {
    const r = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + CFG.groqKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: CFG.groqModel,
          messages: [
            { role: 'system', content: SYSTEM },
            ...history
          ],
          temperature: 0.7,
          max_tokens: 2000
        })
      }
    );

    if (!r.ok) {
      const detail = await r.text();
      console.error('Groq error:', r.status, detail);

      const msg =
        r.status === 401 ? 'Groq rejected the API key.' :
        r.status === 429 ? 'Rate limit reached. Try again later.' :
        r.status === 400 || r.status === 404
          ? 'Groq rejected the model or request. Check GROQ_MODEL.'
          : 'AI request failed (' + r.status + ').';

      return json(res, 502, { error: msg });
    }

    const data = await r.json();
    const reply = data.choices?.[0]?.message?.content;

    if (!reply) {
      return json(res, 502, {
        error: 'The AI returned an empty response.'
      });
    }

    return json(res, 200, { reply: reply.trim() });

  } catch (error) {
    console.error('Chat error:', error);

    return json(res, 502, {
      error: 'Could not reach the AI service.'
    });
  }
}

const PUBLIC = path.resolve(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json'
};

function serveStatic(pathname, res) {
  let decoded;

  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return json(res, 400, { error: 'Invalid URL.' });
  }

  const relative = decoded === '/' ? 'index.html' : decoded.slice(1);
  const file = path.resolve(PUBLIC, relative);

  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) {
    return json(res, 403, { error: 'Forbidden.' });
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      return json(res, 404, { error: 'Not found.' });
    }

    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });

    res.end(data);
  });
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/status') {
      if (req.method !== 'GET') {
        return json(res, 405, { error: 'Method not allowed.' });
      }

      return json(res, 200, {
        chat: !!(CFG.groqKey && CFG.groqModel),
        model: CFG.groqModel,
        locked: !!CFG.access
      });
    }

    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'POST') {
        return json(res, 405, { error: 'Method not allowed.' });
      }

      if (CFG.access &&
          req.headers['x-access-code'] !== CFG.access) {
        return json(res, 401, { error: 'Access code required.' });
      }

      const body = await readBody(req);

      if (url.pathname === '/api/chat') {
        return await chat(res, body);
      }

      return json(res, 404, { error: 'Not found.' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { error: 'Method not allowed.' });
    }

    serveStatic(url.pathname, res);

  } catch (error) {
    console.error('Server error:', error);

    if (!res.headersSent) {
      json(res, 500, { error: 'Server error.' });
    }
  }

}).listen(CFG.port, '0.0.0.0', () => {
  console.log('ULTRON online on port ' + CFG.port);

  if (!CFG.groqKey) {
    console.log('Warning: GROQ_API_KEY is missing.');
  }

  if (!CFG.groqModel) {
    console.log('Warning: GROQ_MODEL is missing.');
  }
});
