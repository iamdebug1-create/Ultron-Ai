
(() => {
'use strict';

const $ = s => document.querySelector(s);

const app = $('#app');
const log = $('#log');
const inp = $('#inp');
const form = $('#cmd');
const statusEl = $('#statusText');
const settings = $('#settings');

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },

  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  }
};

let msgs = store.get('ultron.msgs', []);
let archive = store.get('ultron.archive', []);
let code = store.get('ultron.code', '');

let busy = false;
let cfg;
let fresh = null;
let err = '';

const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const save = () => {
  store.set('ultron.msgs', msgs);
  store.set('ultron.archive', archive);
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

/* ---------- rendering ---------- */

function render() {
  app.classList.toggle(
    'chatting',
    msgs.length > 0 || busy || !!err
  );

  log.replaceChildren();

  for (const m of msgs) {
    const d = el(
      'div',
      'm ' + (m.role === 'user' ? 'user' : 'ai') +
      (m.id === fresh ? ' fresh' : '')
    );

    d.appendChild(el('div', 'txt', m.content));
    log.appendChild(d);
  }

  if (busy) {
    const t = el('div', 'm ai think fresh');
    t.innerHTML = '<i></i><i></i><i></i>';
    log.appendChild(t);
  }

  if (err) {
    log.appendChild(el('div', 'm err fresh', err));
  }

  $('#chat').scrollTop = $('#chat').scrollHeight;
}

/* ---------- status ---------- */

function refresh() {
  const state =
    busy ? 'processing' :
    cfg === undefined ? 'online' :
    cfg === null ? 'offline' :
    cfg.chat ? 'online' : 'setup';

  app.dataset.state = state;

  statusEl.textContent = {
    processing: 'PROCESSING',
    online: 'SYSTEM ONLINE',
    offline: 'SYSTEM OFFLINE',
    setup: 'SETUP REQUIRED'
  }[state];
}

/* ---------- server ---------- */

async function call(endpoint, body) {
  let r;

  try {
    r = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-access-code': code
      },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error(
      'Cannot reach the ULTRON server. Check your connection.'
    );
  }

  if (!r.ok) {
    let message = 'Request failed (' + r.status + ').';

    try {
      message = (await r.json()).error || message;
    } catch {}

    if (r.status === 401) {
      openSettings();
    }

    throw new Error(message);
  }

  return r;
}

async function loadCfg() {
  try {
    const r = await fetch('/api/status');

    if (!r.ok) throw new Error();

    cfg = await r.json();
  } catch {
    cfg = null;
  }

  refresh();
  renderSettings();
}

/* ---------- chat ---------- */

async function send(text) {
  text = (text || '').trim();

  if (!text || busy) return;

  err = '';

  const userMessage = {
    id: uid(),
    role: 'user',
    content: text
  };

  fresh = userMessage.id;
  msgs.push(userMessage);
  save();

  inp.value = '';

  busy = true;
  refresh();
  render();

  try {
    const r = await call('/api/chat', {
      messages: msgs.map(({ role, content }) => ({
        role,
        content
      }))
    });

    const data = await r.json();

    if (typeof data.reply !== 'string' || !data.reply.trim()) {
      throw new Error('ULTRON returned an empty response.');
    }

    const aiMessage = {
      id: uid(),
      role: 'assistant',
      content: data.reply.trim()
    };

    fresh = aiMessage.id;
    msgs.push(aiMessage);
    save();

    busy = false;
    refresh();
    render();

  } catch (error) {
    busy = false;
    err = error.message;
    refresh();
    render();
  }
}

/* ---------- conversations ---------- */

function newChat() {
  if (busy) return;

  if (msgs.length) {
    archive = [
      { ts: Date.now(), msgs },
      ...archive
    ].slice(0, 20);
  }

  msgs = [];
  err = '';

  save();
  render();
  renderSettings();
}

function restore(i) {
  if (busy) return;

  const [conversation] = archive.splice(i, 1);

  if (!conversation) return;

  if (msgs.length) {
    archive.unshift({
      ts: Date.now(),
      msgs
    });
  }

  msgs = conversation.msgs;
  err = '';

  save();
  render();
  closeSettings();
}

function clearAll() {
  if (busy) return;

  if (!confirm('Delete all conversation history? This cannot be undone.')) {
    return;
  }

  msgs = [];
  archive = [];
  err = '';

  save();
  render();
  renderSettings();
}

/* ---------- settings ---------- */

function renderSettings() {
  const wait = cfg === undefined
    ? 'Checking...'
    : cfg === null
      ? 'Server unreachable'
      : null;

  $('#sChat').textContent =
    wait || (cfg.chat ? 'Groq · ' + cfg.model : 'Not configured');

  $('#codeRow').hidden = !(cfg && cfg.locked);

  $('#code').value = code;

  const history = $('#hist');
  history.replaceChildren();

  if (!archive.length) {
    history.appendChild(
      el('p', 'note', 'Past conversations will appear here.')
    );
  }

  archive.forEach((conversation, i) => {
    const b = el('button', 'hist');
    b.type = 'button';

    const first =
      conversation.msgs.find(m => m.role === 'user') || {};

    b.append(
      el('span', 't', (first.content || 'Conversation').slice(0, 60)),
      el('span', 'd', new Date(conversation.ts).toLocaleDateString())
    );

    b.onclick = () => restore(i);

    history.appendChild(b);
  });

  $('#btnClear').disabled =
    !msgs.length && !archive.length;

  $('#btnNew').disabled = !msgs.length || busy;
}

function openSettings() {
  settings.classList.add('open');
  settings.setAttribute('aria-hidden', 'false');
  renderSettings();
}

function closeSettings() {
  settings.classList.remove('open');
  settings.setAttribute('aria-hidden', 'true');
}

/* ---------- interface ---------- */

form.addEventListener('submit', event => {
  event.preventDefault();
  send(inp.value);
});

$('#btnMenu').addEventListener('click', openSettings);

$('#btnClose').addEventListener('click', closeSettings);

settings.addEventListener('click', event => {
  if (event.target === settings) closeSettings();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeSettings();
});

$('#btnNew').addEventListener('click', () => {
  newChat();
  closeSettings();
});

$('#btnClear').addEventListener('click', clearAll);

$('#code').addEventListener('change', event => {
  code = event.target.value.trim();
  store.set('ultron.code', code);
});

if (window.visualViewport) {
  const fit = () => {
    app.style.height = window.visualViewport.height + 'px';
    window.scrollTo(0, 0);
  };

  window.visualViewport.addEventListener('resize', fit);
  fit();
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
refresh();
loadCfg();

})();

  
