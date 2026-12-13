
/* Shared helpers for staff screens (kitchen + floor): PIN gate, API calls, live updates, beep. */
const Staff = (() => {
  let pin = '';
  try { pin = sessionStorage.getItem('staffPin') || ''; } catch {}

  async function api(path, body) {
    const r = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Staff-Pin': pin },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { showGate(); throw new Error('locked'); }
    if (!r.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function showGate() {
    let g = document.getElementById('gate');
    if (!g) {
      g = document.createElement('div');
      g.id = 'gate'; g.className = 'gate';
      g.innerHTML = `<form><h2>Staff access</h2><p>Enter the staff PIN to continue.</p>
        <input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="12" autofocus>
        <div class="err" id="pinerr"></div><button class="btn" style="width:100%">Unlock</button></form>`;
      document.body.appendChild(g);
      g.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        const v = g.querySelector('#pin').value;
        const r = await fetch('/api/staff/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: v }) });
        if (r.ok) {
          pin = v; try { sessionStorage.setItem('staffPin', v); } catch {}
          g.classList.remove('show'); location.reload();
        } else {
          const d = await r.json().catch(() => ({}));
          g.querySelector('#pinerr').textContent = d.error || 'Wrong PIN';
        }
      };
    }
    g.classList.add('show');
    setTimeout(() => g.querySelector('#pin').focus(), 50);
  }

  /** Subscribe to server events; on any event call handler. Shows the live dot. */
  function live(onEvent) {
    const dot = document.getElementById('live');
    const es = new EventSource('/api/events');
    es.onopen = () => dot && dot.classList.add('on');
    es.onerror = () => dot && dot.classList.remove('on');
    ['update', 'menu', 'new-order', 'call'].forEach((t) => es.addEventListener(t, (e) => onEvent(t, JSON.parse(e.data || '{}'))));
  }

  let ctx, muted = false;
  try { muted = localStorage.getItem('dfMuted') === '1'; } catch {}
  const isMuted = () => muted;
  function setMuted(v) { muted = !!v; try { localStorage.setItem('dfMuted', v ? '1' : '0'); } catch {} }
  function beep(freq = 880, ms = 140, times = 1) {
    if (muted) return;
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < times; i++) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
        const t = ctx.currentTime + i * (ms / 1000 + 0.08);
        g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
        o.start(t); o.stop(t + ms / 1000);
      }
    } catch {}
  }

  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200);
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };

  return { api, live, beep, toast, esc, mmss, isMuted, setMuted, hasPin: () => !!pin, showGate };
})();

