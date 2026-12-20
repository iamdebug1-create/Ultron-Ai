(() => {
'use strict';
const $ = (s) => document.querySelector(s);
const app = $('#app'), log = $('#log'), inp = $('#inp'), form = $('#cmd');
const statusEl = $('#statusText'), settings = $('#settings');

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};
let msgs = store.get('ultron.msgs', []);
let archive = store.get('ultron.archive', []);
let opts = store.get('ultron.opts', { autoSpeak: true });
let code = store.get('ultron.code', '');
let busy = false, listening = false, speakingId = null, token = 0, fresh = null, err = '';
let cfg; // undefined = still checking, null = server unreachable
const player = new Audio();       // one shared player: prevents overlapping speech
const urls = new Map();           // message id -> audio blob URL (replay without re-generating)
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const save = () => { store.set('ultron.msgs', msgs); store.set('ultron.archive', archive); };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const ICON_PLAY = '<svg viewBox="0 0 24 24" width="12" height="12"><path d="M6 3l15 9-15 9z" fill="currentColor"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24" width="12" height="12"><rect x="5" y="5" width="14" height="14" fill="currentColor"/></svg>';

/* ---------- rendering ---------- */
function render() {
  app.classList.toggle('chatting', msgs.length > 0 || busy || !!err);
  log.replaceChildren();
  for (const m of msgs) {
    const d = el('div', 'm ' + (m.role === 'user' ? 'user' : 'ai') + (m.id === fresh ? ' fresh' : ''));
    d.appendChild(el('div', 'txt', m.content));
    if (m.role === 'assistant') {
      const on = speakingId === m.id;
      const b = el('button', 'play' + (on ? ' on' : ''));
      b.type = 'button';
      b.innerHTML = on ? ICON_STOP : ICON_PLAY;
      b.append(on ? 'Stop' : urls.has(m.id) ? 'Replay' : 'Play');
      if (on) { const v = el('span', 'viz'); v.innerHTML = '<i></i><i></i><i></i><i></i><i></i>'; b.append(v); }
      b.onclick = () => speak(m.id);
      d.appendChild(b);
    }
    log.appendChild(d);
  }
  if (busy) { const t = el('div', 'm ai think fresh'); t.innerHTML = '<i></i><i></i><i></i>'; log.appendChild(t); }
  if (err) log.appendChild(el('div', 'm err fresh', err));
  $('#chat').scrollTop = $('#chat').scrollHeight;
}

function refresh() {
  const s = listening ? 'listening' : busy ? 'processing' : speakingId ? 'speaking'
    : cfg === undefined ? 'online' : cfg === null ? 'offline' : cfg.chat ? 'online' : 'setup';
  app.dataset.state = s;
  statusEl.textContent = { listening: 'LISTENING', processing: 'PROCESSING', speaking: 'SPEAKING',
    online: 'SYSTEM ONLINE', offline: 'SYSTEM OFFLINE', setup: 'SETUP REQUIRED' }[s];
}

/* ---------- server calls ---------- */
async function call(path, body) {
  let r;
  try {
    r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-access-code': code }, body: JSON.stringify(body) });
  } catch { throw new Error('Cannot reach the ULTRON server. Check your connection.'); }
  if (!r.ok) {
    let m = 'Request failed (' + r.status + ').';
    try { m = (await r.json()).error || m; } catch { /* keep default */ }
    if (r.status === 401) openSettings();
    throw new Error(m);
  }
  return r;
}

async function loadCfg() {
  try { cfg = await (await fetch('/api/status')).json(); } catch { cfg = null; }
  refresh(); renderSettings();
}

/* ---------- chat ---------- */
async function send(text) {
  text = (text || '').trim();
  if (!text || busy) return;
  unlock(); stopSpeech();
  err = '';
  const u = { id: uid(), role: 'user', content: text };
  fresh = u.id; msgs.push(u); save(); inp.value = '';
  busy = true; refresh(); render();
  try {
    const r = await call('/api/chat', { messages: msgs.map(({ role, content }) => ({ role, content })) });
    const { reply } = await r.json();
    const a = { id: uid(), role: 'assistant', content: reply };
    fresh = a.id; msgs.push(a); save(); busy = false; refresh(); render();
    if (opts.autoSpeak) speak(a.id);
  } catch (e) {
    busy = false; err = e.message; refresh(); render();
  }
}

/* ---------- voice output ---------- */
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
let unlocked = false;
function unlock() { // mobile browsers only allow audio after a tap; this "arms" the player on the first one
  if (unlocked) return; unlocked = true;
  player.src = SILENT; player.play().catch(() => {});
}
function stopSpeech() {
  token++; player.pause();
  if (speakingId) { speakingId = null; refresh(); render(); }
}
async function speak(id) {
  if (speakingId === id) return stopSpeech();
  stopSpeech();
  const m = msgs.find((x) => x.id === id); if (!m) return;
  const my = ++token; speakingId = id; refresh(); render();
  try {
    let u = urls.get(id);
    if (!u) {
      const r = await call('/api/tts', { text: m.content });
      const blob = await r.blob();
      if (my !== token) return;
      u = URL.createObjectURL(blob); urls.set(id, u);
    }
    player.src = u;
    await player.play();
  } catch (e) {
    if (my === token) { speakingId = null; err = e.message; refresh(); render(); }
  }
}
player.onended = () => { speakingId = null; refresh(); render(); };

/* ---------- voice input ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function toggleMic() {
  if (!SR) { err = 'Voice input is not supported in this browser. Try Chrome on Android or Safari on iPhone, or type your command.'; render(); return; }
  if (listening) { rec.stop(); return; }
  unlock(); stopSpeech(); err = '';
  rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = false;
  rec.onresult = (e) => { let t = ''; for (const r of e.results) t += r[0].transcript; inp.value = t; };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') err = 'Microphone access is blocked. Allow it in your browser\'s site settings, then try again.';
    else if (e.error === 'no-speech') err = 'No speech detected. Tap the microphone and try again.';
    else if (e.error !== 'aborted') err = 'Voice input failed (' + e.error + ').';
    render();
  };
  rec.onend = () => { listening = false; refresh(); if (inp.value.trim()) send(inp.value); else render(); };
  try { rec.start(); listening = true; refresh(); } catch { /* already started */ }
}

/* ---------- conversations ---------- */
function newChat() {
  stopSpeech();
  if (msgs.length) archive = [{ ts: Date.now(), msgs }, ...archive].slice(0, 20);
  msgs = []; err = ''; save(); render(); renderSettings();
}
function restore(i) {
  stopSpeech();
  const [t] = archive.splice(i, 1);
  if (msgs.length) archive.unshift({ ts: Date.now(), msgs });
  msgs = t.msgs; err = ''; save(); render(); closeSettings();
}
function clearAll() {
  if (!confirm('Delete all conversation history? This cannot be undone.')) return;
  stopSpeech(); msgs = []; archive = []; err = '';
  urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear();
  save(); render(); renderSettings();
}

/* ---------- settings ---------- */
function renderSettings() {
  const wait = cfg === undefined ? 'Checking…' : cfg === null ? 'Server unreachable' : null;
  $('#sChat').textContent = wait || (cfg.chat ? 'Groq · ' + cfg.model : 'Not configured');
  $('#sVoice').textContent = wait || (cfg.voice ? 'Fish Audio · ready' : 'Not configured');
  $('#codeRow').hidden = !(cfg && cfg.locked);
  $('#code').value = code; $('#autoSpeak').checked = !!opts.autoSpeak;
  const h = $('#hist'); h.replaceChildren();
  if (!archive.length) h.appendChild(el('p', 'note', 'Past conversations will appear here.'));
  archive.forEach((a, i) => {
    const b = el('button', 'hist'); b.type = 'button';
    const first = (a.msgs.find((m) => m.role === 'user') || {}).content || 'Conversation';
    b.append(el('span', 't', first.slice(0, 60)), el('span', 'd', new Date(a.ts).toLocaleDateString()));
    b.onclick = () => restore(i);
    h.appendChild(b);
  });
  $('#btnClear').disabled = !msgs.length && !archive.length;
  $('#btnNew').disabled = !msgs.length;
}
function openSettings() { settings.classList.add('open'); settings.setAttribute('aria-hidden', 'false'); renderSettings(); }
function closeSettings() { settings.classList.remove('open'); settings.setAttribute('aria-hidden', 'true'); }

/* ---------- wiring ---------- */
form.addEventListener('submit', (e) => { e.preventDefault(); send(inp.value); });
$('#mic').addEventListener('click', toggleMic);
$('#btnMenu').addEventListener('click', openSettings);
$('#btnClose').addEventListener('click', closeSettings);
settings.addEventListener('click', (e) => { if (e.target === settings) closeSettings(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSettings(); });
$('#btnStop').addEventListener('click', stopSpeech);
$('#btnNew').addEventListener('click', () => { newChat(); closeSettings(); });
$('#btnClear').addEventListener('click', clearAll);
$('#autoSpeak').addEventListener('change', (e) => { opts.autoSpeak = e.target.checked; store.set('ultron.opts', opts); });
$('#code').addEventListener('change', (e) => { code = e.target.value.trim(); store.set('ultron.code', code); });

if (window.visualViewport) { // keep the command bar above the on-screen keyboard
  const fit = () => { app.style.height = window.visualViewport.height + 'px'; window.scrollTo(0, 0); };
  window.visualViewport.addEventListener('resize', fit); fit();
}
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});

render(); refresh(); loadCfg();
})();
