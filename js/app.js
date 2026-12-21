/* Ruleta de decisiones — PWA offline, datos solo en este teléfono. */
(function () {
  'use strict';
  var KEY = 'ruleta:v1';
  var COLORS = ['#ff5d8f','#ffb703','#06d6a0','#118ab2','#8338ec','#fb5607','#3a86ff','#ef476f',
                '#ffd166','#06d6a0','#118ab2','#9b5de5','#f15bb5','#00bbf9','#00f5d4','#fee440'];
  var PRESETS = [
    { name: 'Sí o no', opts: ['Sí', 'No'] },
    { name: '¿Qué comemos?', opts: ['Tacos', 'Pizza', 'Sushi', 'Hamburguesa', 'Ensalada', 'Pasta'] },
    { name: 'Planes', opts: ['Cine', 'Parque', 'Quedarnos en casa', 'Salir a caminar', 'Juegos'] },
    { name: 'Números', opts: ['1','2','3','4','5','6','7','8','9','10'] },
    { name: '¿Quién paga?', opts: ['Yo', 'Tú', 'Mitad y mitad'] }
  ];

  function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
  function $(s, r) { return (r || document).querySelector(s); }
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === 'text') el.textContent = props[k];
      else if (k === 'class') el.className = props[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), props[k]);
      else el.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function norm(s) {
    return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function hash(s) { var x = 5381; for (var i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) >>> 0; return x; }
  var GATE = 512458479; /* palabra clave, no va en texto plano */

  /* ---------- Estado ---------- */
  var state = { theme: 'light', options: ['Sí', 'No', 'Tal vez'], name: '',
    products: [{ id: 'equipo', name: 'Equipo', kind: 'amount', priceCents: 0 }], entries: [], rate: '' };
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var d = JSON.parse(raw);
        if (Array.isArray(d.options) && d.options.length) state.options = d.options.slice(0, 24);
        if (d.theme === 'dark' || d.theme === 'light') state.theme = d.theme;
        if (typeof d.name === 'string') state.name = d.name;
        if (Array.isArray(d.products)) state.products = d.products.filter(function (p) { return p && p.id && p.name; });
        if (Array.isArray(d.entries)) state.entries = d.entries.filter(function (e) { return e && e.date && e.items; });
        if (d.rate != null) state.rate = String(d.rate);
      }
    } catch (e) {}
    prune();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', state.theme === 'dark' ? '#101014' : '#820ad1');
  }
  function toggleTheme() { state.theme = state.theme === 'dark' ? 'light' : 'dark'; save(); applyTheme(); render(); }

  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 2400);
  }

  /* ---------- Fechas: semana jueves a miércoles ---------- */
  var DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  var MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  function atMidnight(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function weekStart(d) { var x = atMidnight(d || new Date()); return addDays(x, -((x.getDay() + 3) % 7)); }
  function iso(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fromIso(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function dayLabel(d) { return cap(DIAS[d.getDay()]) + ' ' + d.getDate(); }
  function rangeLabel(start) {
    var end = addDays(start, 6);
    if (start.getMonth() === end.getMonth())
      return 'jueves ' + start.getDate() + ' al miércoles ' + end.getDate() + ' de ' + MESES[end.getMonth()];
    return 'jueves ' + start.getDate() + ' de ' + MESES[start.getMonth()] +
           ' al miércoles ' + end.getDate() + ' de ' + MESES[end.getMonth()];
  }
  function prune() {
    var limit = iso(addDays(weekStart(), -35)); /* semana actual + 5 anteriores */
    state.entries = state.entries.filter(function (e) { return e.date >= limit; });
  }

  /* ---------- Dinero ---------- */
  function fmt(cents) {
    var neg = cents < 0; cents = Math.abs(Math.round(cents));
    var s = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-$' : '$') + s + '.' + String(cents % 100).padStart(2, '0');
  }
  function parseNum(v) {
    var n = parseFloat(String(v == null ? '' : v).replace(',', '.'));
    return isFinite(n) ? n : NaN;
  }
  function entryTotal(e) {
    return e.items.reduce(function (a, it) { return a + Math.round(it.qty * it.priceCents); }, 0);
  }
  function dayEntry(dateIso) {
    return state.entries.find(function (e) { return e.date === dateIso; }) || null;
  }
  function weekTotal(start) {
    var a = iso(start), b = iso(addDays(start, 6));
    return state.entries.filter(function (e) { return e.date >= a && e.date <= b; })
      .reduce(function (acc, e) { return acc + entryTotal(e); }, 0);
  }
  function rateNum() { var r = parseNum(state.rate); return r > 0 ? r : 0; }
  function itemLabel(it) {
    return it.kind === 'amount' ? it.name + (it.note ? ' (' + it.note + ')' : '') + ' ' + fmt(it.priceCents)
                                : it.qty + ' × ' + it.name;
  }

  /* ---------- Vista actual: siempre empieza en la ruleta ---------- */
  var view = 'wheel';
  var spinning = false, rotation = 0, winner = '';

  function render() {
    applyTheme();
    var app = $('#app');
    app.replaceChildren(view === 'bank' ? renderBank() : renderWheel());
    if (view === 'wheel') drawWheel();
    window.scrollTo(0, 0);
  }

  /* ================= RULETA ================= */
  function drawWheel() {
    var cv = $('#wheel'); if (!cv) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var size = cv.clientWidth || 340;
    cv.width = size * dpr; cv.height = size * dpr;
    var ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    var c = size / 2, r = c - 6, opts = state.options, n = opts.length;
    var seg = (Math.PI * 2) / Math.max(1, n);
    ctx.clearRect(0, 0, size, size);
    for (var i = 0; i < n; i++) {
      var a0 = rotation + i * seg, a1 = a0 + seg;
      ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, r, a0, a1); ctx.closePath();
      ctx.fillStyle = COLORS[i % COLORS.length]; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.save(); ctx.translate(c, c); ctx.rotate(a0 + seg / 2);
      var mid = ((a0 + seg / 2) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      var flip = mid > Math.PI / 2 && mid < Math.PI * 1.5;
      if (flip) ctx.rotate(Math.PI);
      ctx.textAlign = flip ? 'left' : 'right'; ctx.fillStyle = '#fff';
      ctx.font = '700 ' + Math.max(12, Math.min(19, 150 / Math.max(4, n))) + 'px system-ui,sans-serif';
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 3;
      var label = opts[i]; if (label.length > 18) label = label.slice(0, 17) + '…';
      ctx.fillText(label, flip ? -(r - 14) : r - 14, 6); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,.15)'; ctx.lineWidth = 3; ctx.stroke();
    for (var j = 0; j < n; j++) {
      var a = rotation + j * seg;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * (r - 2), c + Math.sin(a) * (r - 2), 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
    }
  }
  var audioCtx = null, lastTick = -1;
  function tick() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 1400; g.gain.setValueAtTime(.06, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, audioCtx.currentTime + .05);
      o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + .06);
    } catch (e) {}
  }
  function spin() {
    if (spinning) return;
    if (state.options.length < 2) { toast('Agrega al menos 2 opciones'); return; }
    spinning = true; winner = '';
    var btn = $('#spinBtn'); if (btn) btn.disabled = true;
    var winEl = $('#winner'); if (winEl) winEl.innerHTML = '';
    var n = state.options.length, seg = (Math.PI * 2) / n;
    var idx = Math.floor(Math.random() * n);
    var pointer = -Math.PI / 2;
    var target = pointer - (idx * seg + seg / 2) + (Math.random() - .5) * seg * .7;
    var turns = Math.PI * 2 * (5 + Math.floor(Math.random() * 3));
    var from = rotation;
    var to = from + turns + ((target - from) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    var dur = 5200 + Math.random() * 1400, t0 = performance.now();
    function frame(t) {
      var p = Math.min(1, (t - t0) / dur);
      var ease = 1 - Math.pow(1 - p, 4);
      rotation = from + (to - from) * ease;
      drawWheel();
      var segIdx = Math.floor(((pointer - rotation) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) / seg);
      if (segIdx !== lastTick) { lastTick = segIdx; if (p < .98) tick(); }
      if (p < 1) requestAnimationFrame(frame);
      else {
        spinning = false; winner = state.options[idx];
        if (navigator.vibrate) navigator.vibrate([60, 40, 120]);
        render();
        confetti();
      }
    }
    requestAnimationFrame(frame);
  }
  function confetti() {
    var cv = document.createElement('canvas');
    cv.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:70';
    cv.width = innerWidth; cv.height = innerHeight; document.body.append(cv);
    var ctx = cv.getContext('2d'), parts = [];
    for (var i = 0; i < 130; i++) parts.push({
      x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * .4,
      vx: (Math.random() - .5) * 3, vy: 2.5 + Math.random() * 3.5,
      s: 5 + Math.random() * 7, r: Math.random() * Math.PI, vr: (Math.random() - .5) * .3,
      c: COLORS[i % COLORS.length]
    });
    var t0 = performance.now();
    (function anim(t) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      parts.forEach(function (p) {
        p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * .6); ctx.restore();
      });
      if (t - t0 < 2600) requestAnimationFrame(anim); else cv.remove();
    })(t0);
  }
  function addOption(text) {
    var v = String(text || '').trim();
    if (!v) return;
    if (hash(norm(v)) === GATE) { view = 'bank'; winner = ''; render(); return; }
    if (state.options.length >= 24) { toast('Máximo 24 opciones'); return; }
    state.options.push(v.slice(0, 40)); save(); render();
    var inp = $('#optInput'); if (inp) inp.focus();
  }
  function renderWheel() {
    var wrap = h('div');
    wrap.append(h('div', { class: 'wheel-top' },
      h('div', {}, h('h1', { text: 'Ruleta de decisiones' }), h('p', { text: 'Escribe tus opciones y gira' })),
      h('button', { class: 'icon-btn', 'aria-label': 'Cambiar tema', onclick: toggleTheme },
        state.theme === 'dark' ? '☀' : '☾')
    ));
    var wheelWrap = h('div', { class: 'wheel-wrap' },
      h('div', { class: 'pointer' }),
      h('canvas', { id: 'wheel', 'aria-label': 'Ruleta' }),
      h('button', { id: 'spinBtn', class: 'spin-btn', onclick: spin }, spinning ? '…' : 'GIRAR')
    );
    wrap.append(wheelWrap);
    var win = h('div', { id: 'winner', class: 'winner' });
    if (winner) win.append(h('small', { text: 'Salió' }), document.createTextNode(winner));
    wrap.append(win);
    if (winner && state.options.length > 2) {
      wrap.append(h('button', { class: 'btn btn-ghost btn-block', onclick: function () {
        var i = state.options.indexOf(winner);
        if (i >= 0) state.options.splice(i, 1);
        winner = ''; save(); render();
      } }, 'Quitar «' + winner + '» y seguir'));
    }
    var presets = h('div', { class: 'presets' });
    PRESETS.forEach(function (p) {
      presets.append(h('button', { class: 'chip', onclick: function () {
        state.options = p.opts.slice(); winner = ''; save(); render();
      } }, p.name));
    });
    wrap.append(presets);
    var input = h('input', { id: 'optInput', type: 'text', placeholder: 'Escribe una opción…', maxlength: '40',
      autocomplete: 'off', enterkeyhint: 'done' });
    var form = h('form', { class: 'add-row', onsubmit: function (e) {
      e.preventDefault(); var v = input.value; input.value = ''; addOption(v);
    } }, input, h('button', { class: 'btn', type: 'submit' }, 'Agregar'));
    wrap.append(form);
    wrap.append(h('div', { class: 'opts-head' },
      h('h2', { text: 'Opciones (' + state.options.length + ')' }),
      h('span', {},
        h('button', { onclick: function () {
          for (var i = state.options.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var tmp = state.options[i]; state.options[i] = state.options[j]; state.options[j] = tmp;
          }
          save(); render();
        } }, 'Mezclar'),
        h('button', { onclick: function () { state.options = []; winner = ''; save(); render(); } }, 'Borrar todo')
      )
    ));
    var list = h('div', { class: 'opts' });
    if (!state.options.length) list.append(h('div', { class: 'empty', text: 'Agrega tu primera opción arriba.' }));
    state.options.forEach(function (o, i) {
      list.append(h('div', { class: 'opt' },
        h('span', { class: 'dot', style: 'background:' + COLORS[i % COLORS.length] }),
        h('span', { text: o }),
        h('button', { 'aria-label': 'Quitar ' + o, onclick: function () {
          state.options.splice(i, 1); save(); render();
        } }, '✕')
      ));
    });
    wrap.append(list);
    return wrap;
  }

  /* ================= APP SECRETA ================= */
  function openSheet(node) {
    var sh = $('#sheet');
    sh.replaceChildren(h('div', { class: 'sheet-box' }, node));
    sh.hidden = false;
    sh.onclick = function (e) { if (e.target === sh) closeSheet(); };
  }
  function closeSheet() { var sh = $('#sheet'); sh.hidden = true; sh.replaceChildren(); }

  function renderBank() {
    if (!state.name) return renderWelcome();
    var start = weekStart(), total = weekTotal(start), rate = rateNum();
    var wrap = h('div');
    var head = h('div', { class: 'bank-head' },
      h('div', { class: 'bank-row' },
        h('div', {},
          h('div', { class: 'hello', text: 'Hola, ' + state.name }),
          h('div', { class: 'week-label', text: 'Semana · ' + rangeLabel(start) })
        ),
        h('div', { class: 'head-btns' },
          h('button', { class: 'icon-btn', 'aria-label': 'Editar productos', onclick: openProducts }, '✎'),
          h('button', { class: 'icon-btn', 'aria-label': 'Cambiar tema', onclick: toggleTheme },
            state.theme === 'dark' ? '☀' : '☾'),
          h('button', { class: 'icon-btn', 'aria-label': 'Volver a la ruleta', onclick: function () {
            view = 'wheel'; render();
          } }, '✕')
        )
      ),
      h('div', { class: 'balance' }, fmt(total), h('small', { text: ' USD' })),
      h('div', { class: 'balance-mxn', text: rate
        ? '≈ ' + fmt(total * rate) + ' MXN · dólar a $' + rate.toFixed(2)
        : 'Acumulado de la semana' })
    );
    wrap.append(head);
    wrap.append(h('div', { class: 'actions' },
      actionBtn('＋', 'Agregar hoy', function () { openDay(iso(new Date())); }),
      actionBtn('⇄', 'Convertir', function () {
        var el = $('#rateInput'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus(); }
      }),
      actionBtn('▦', 'Historial', function () {
        var el = $('#history'); if (el) el.scrollIntoView({ behavior: 'smooth' });
      }),
      actionBtn('✎', 'Productos', openProducts)
    ));

    wrap.append(h('div', { class: 'sec', text: 'Esta semana' }));
    var card = h('div', { class: 'card' });
    for (var i = 0; i < 7; i++) {
      (function (d) {
        var e = dayEntry(iso(d));
        var detail = e && e.items.length
          ? e.items.map(itemLabel).join(' · ')
          : 'Sin registro';
        var isToday = iso(d) === iso(new Date());
        card.append(h('button', { class: 'row', onclick: function () { openDay(iso(d)); } },
          h('span', {},
            h('span', { class: 't', text: dayLabel(d) }),
            isToday ? h('span', { class: 'today-tag', text: 'HOY' }) : null,
            h('div', { class: 's', text: detail })
          ),
          h('span', {}, h('span', { class: 'amt', text: fmt(e ? entryTotal(e) : 0) }),
            h('span', { class: 'chev', text: ' ›' }))
        ));
      })(addDays(start, i));
    }
    wrap.append(card);

    /* Convertidor */
    var rateInput = h('input', { id: 'rateInput', type: 'number', inputmode: 'decimal', step: '0.01', min: '0',
      placeholder: 'Ej. 17.98', value: state.rate || '' });
    var convOut = h('span', { class: 'conv-out', text: rate ? fmt(total * rate) + ' MXN' : '— MXN' });
    rateInput.addEventListener('input', function () {
      state.rate = rateInput.value; save();
      var r = rateNum();
      convOut.textContent = r ? fmt(total * r) + ' MXN' : '— MXN';
      var mxn = $('.balance-mxn');
      if (mxn) mxn.textContent = r ? '≈ ' + fmt(total * r) + ' MXN · dólar a $' + r.toFixed(2)
                                   : 'Acumulado de la semana';
    });
    wrap.append(h('div', { class: 'conv' },
      h('label', { text: 'Convertir a pesos · ¿a cuánto está el dólar?' }),
      h('div', { class: 'conv-row' }, rateInput, convOut)
    ));

    /* Historial: 5 semanas anteriores, solo lectura */
    wrap.append(h('div', { class: 'sec', id: 'history', text: 'Semanas anteriores' }));
    var hist = h('div', { class: 'card' });
    var any = false;
    for (var w = 1; w <= 5; w++) {
      (function (ws) {
        var t = weekTotal(ws);
        var has = state.entries.some(function (e) {
          return e.date >= iso(ws) && e.date <= iso(addDays(ws, 6));
        });
        if (!has) return;
        any = true;
        var detail = h('div', { class: 'hist-detail', hidden: '' });
        for (var i = 0; i < 7; i++) {
          var d = addDays(ws, i), e = dayEntry(iso(d));
          if (!e || !e.items.length) continue;
          detail.append(h('div', { class: 'hd' },
            h('span', { text: dayLabel(d) }), h('b', { text: fmt(entryTotal(e)) })));
          detail.append(h('div', { class: 'hp', text: e.items.map(function (it) {
            return it.kind === 'amount' ? itemLabel(it)
              : it.qty + ' × ' + it.name + ' (' + fmt(it.priceCents) + ')';
          }).join(' · ') }));
        }
        hist.append(h('button', { class: 'row', onclick: function () { detail.hidden = !detail.hidden; } },
          h('span', {},
            h('span', { class: 't', text: 'Semana del ' + rangeLabel(ws) }),
            h('div', { class: 's readonly', text: 'Registro · solo lectura' })
          ),
          h('span', {}, h('span', { class: 'amt', text: fmt(t) }), h('span', { class: 'chev', text: ' ›' }))
        ), detail);
      })(addDays(start, -7 * w));
    }
    if (!any) hist.append(h('div', { class: 'empty', text: 'Todavía no hay semanas anteriores.' }));
    wrap.append(hist);
    return wrap;
  }
  function actionBtn(icon, label, fn) {
    return h('button', { class: 'act', onclick: fn },
      h('span', { class: 'circ', text: icon }), label);
  }
  function renderWelcome() {
    var input = h('input', { type: 'text', placeholder: 'Tu nombre', maxlength: '30', autocomplete: 'off' });
    var err = h('div', { class: 'err' });
    function go() {
      var v = input.value.trim();
      if (!v) { err.textContent = 'Escribe tu nombre para empezar.'; return; }
      state.name = v; save(); render();
    }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    return h('div', { class: 'welcome' },
      h('h2', { text: '¡Hola!' }),
      h('p', { text: 'Primera vez por aquí. ¿Cómo te llamas? Tu nombre se queda guardado solo en este teléfono.' }),
      h('div', { class: 'field' }, h('label', { text: 'Nombre' }), input),
      err,
      h('button', { class: 'btn btn-block', onclick: go }, 'Empezar'),
      h('button', { class: 'btn btn-ghost btn-block', style: 'margin-top:8px', onclick: function () {
        view = 'wheel'; render();
      } }, 'Volver')
    );
  }

  /* ---------- Día: agregar cantidades ---------- */
  function openDay(dateIso) {
    var d = fromIso(dateIso);
    var start = weekStart();
    if (dateIso < iso(start)) { toast('Esa semana ya quedó como registro'); return; }
    var existing = dayEntry(dateIso);
    var qtyById = {}, archived = [];
    if (existing) existing.items.forEach(function (it) {
      var prod = state.products.find(function (p) { return p.id === it.productId; });
      if (prod) qtyById[it.productId] = prod.kind === 'amount' ? it.priceCents / 100 : it.qty;
      else archived.push(it);
    });
    var box = h('div');
    box.append(h('h2', { text: dayLabel(d) }),
      h('div', { class: 'sub', text: 'Pon las cantidades de hoy y guarda. Se suma al acumulado de la semana.' }));
    var inputs = {};
    if (!state.products.length && !archived.length) {
      box.append(h('div', { class: 'empty', text: 'Todavía no tienes productos. Agrégalos con el lápiz ✎.' }));
    }
    state.products.forEach(function (p) {
      if (p.kind === 'amount') {
        var amt = h('input', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0',
          value: qtyById[p.id] != null ? String(qtyById[p.id]) : '', placeholder: '0.00' });
        inputs[p.id] = amt;
        var teamProds = state.products.filter(function (x) { return x.kind !== 'amount'; });
        var sel = h('select', { class: 'team-sel', 'aria-label': 'Producto que corrieron en equipo' });
        sel.append(h('option', { value: '' }, '¿Qué producto?'));
        teamProds.forEach(function (tp) {
          sel.append(h('option', { value: tp.id }, tp.name + ' · ' + fmt(tp.priceCents)));
        });
        var qtyIn = h('input', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0', placeholder: '¿Cuántas?' });
        var peopleIn = h('input', { class: 'people', type: 'number', inputmode: 'numeric', step: '1', min: '1', placeholder: '¿Entre?' });
        function teamCalc() {
          var tp = teamProds.find(function (x) { return x.id === sel.value; });
          var q = parseNum(qtyIn.value), n = parseNum(peopleIn.value);
          if (tp && q > 0 && n >= 1) {
            amt.value = String(Math.round((tp.priceCents / 100) * q / n * 100) / 100);
            amt.dataset.note = tp.name + ' ×' + q + ' ÷' + n;
          } else amt.dataset.note = '';
        }
        sel.addEventListener('change', teamCalc);
        qtyIn.addEventListener('input', teamCalc);
        peopleIn.addEventListener('input', teamCalc);
        amt.addEventListener('input', function () { amt.dataset.note = ''; });
        box.append(h('div', { class: 'prod-row team-row' },
          h('div', { class: 'prod-info' },
            h('div', { class: 'n', text: p.name }),
            h('div', { class: 'p', text: teamProds.length
              ? 'Producto × cuántas ÷ entre cuántos, o escribe cuánto te tocó (USD)'
              : 'Escribe cuánto te tocó (USD). Agrega productos con ✎ para la operación en equipo.' })),
          h('div', { class: 'amount-box' },
            h('div', { class: 'amount-main' }, h('span', { text: '$' }), amt),
            teamProds.length ? h('div', { class: 'team-op' }, sel, '×', qtyIn, '÷', peopleIn) : null
          )
        ));
        return;
      }
      var input = h('input', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0',
        value: qtyById[p.id] != null ? String(qtyById[p.id]) : '', placeholder: '0' });
      inputs[p.id] = input;
      var line = h('span', { class: 'line-total', text: fmt((qtyById[p.id] || 0) * p.priceCents) });
      function upd() { var q = parseNum(input.value); line.textContent = fmt((q > 0 ? q : 0) * p.priceCents); }
      input.addEventListener('input', upd);
      box.append(h('div', { class: 'prod-row' },
        h('div', { class: 'prod-info' },
          h('div', { class: 'n', text: p.name }),
          h('div', { class: 'p', text: fmt(p.priceCents) + ' USD c/u' })),
        h('div', { class: 'qty' },
          h('button', { 'aria-label': 'Menos', onclick: function () {
            input.value = String(Math.max(0, (parseNum(input.value) || 0) - 1)); upd();
          } }, '−'),
          input,
          h('button', { 'aria-label': 'Más', onclick: function () {
            input.value = String((parseNum(input.value) || 0) + 1); upd();
          } }, '＋')
        ),
        line
      ));
    });
    archived.forEach(function (it) {
      box.append(h('div', { class: 'prod-row' },
        h('div', { class: 'prod-info' },
          h('div', { class: 'n', text: it.name }),
          h('div', { class: 'p', text: itemLabel(it) + ' · ya no está en tus productos' })),
        h('span', { class: 'line-total', text: fmt(it.qty * it.priceCents) })
      ));
    });
    box.append(h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn btn-ghost', onclick: closeSheet }, 'Cancelar'),
      h('button', { class: 'btn', onclick: function () {
        var items = archived.slice();
        state.products.forEach(function (p) {
          var q = parseNum(inputs[p.id].value);
          if (!(q > 0)) return;
          if (p.kind === 'amount')
            items.push({ productId: p.id, name: p.name, kind: 'amount',
                         priceCents: Math.round(q * 100), qty: 1,
                         note: inputs[p.id].dataset.note || '' });
          else
            items.push({ productId: p.id, name: p.name, priceCents: p.priceCents,
                         qty: Math.round(q * 100) / 100 });
        });
        state.entries = state.entries.filter(function (e) { return e.date !== dateIso; });
        if (items.length) state.entries.push({ date: dateIso, items: items });
        save(); closeSheet(); render(); toast('Guardado ✓');
      } }, 'Guardar')
    ));
    openSheet(box);
  }

  /* ---------- Productos ---------- */
  function openProducts() {
    var box = h('div');
    box.append(h('h2', { text: 'Mis productos' }),
      h('div', { class: 'sub', text: 'Los productos que corres y cuánto te pagan por cada uno (USD). Equipo se apunta por monto, porque el pago se divide. Cambiar un precio no altera las semanas ya cerradas.' }));
    if (!state.products.length)
      box.append(h('div', { class: 'empty', text: 'Agrega tu primer producto abajo.' }));
    state.products.forEach(function (p) {
      box.append(h('div', { class: 'prod-row' },
        h('div', { class: 'prod-info' },
          h('div', { class: 'n', text: p.name }),
          h('div', { class: 'p', text: p.kind === 'amount' ? 'Se apunta por monto (USD)' : fmt(p.priceCents) + ' USD c/u' })),
        h('button', { class: 'chip', onclick: function () { editProduct(p); } }, 'Editar'),
        h('button', { class: 'chip', onclick: function () {
          state.products = state.products.filter(function (x) { return x.id !== p.id; });
          save(); openProducts();
        } }, 'Quitar')
      ));
    });
    box.append(h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn btn-ghost', onclick: closeSheet }, 'Cerrar'),
      h('button', { class: 'btn', onclick: function () { editProduct(null); } }, '＋ Agregar producto')
    ));
    /* Nombre editable */
    var nameInput = h('input', { type: 'text', value: state.name, maxlength: '30' });
    box.append(h('div', { class: 'field', style: 'margin-top:20px' },
      h('label', { text: 'Tu nombre' }), nameInput),
      h('button', { class: 'btn btn-ghost btn-block', onclick: function () {
        var v = nameInput.value.trim();
        if (v) { state.name = v; save(); closeSheet(); render(); toast('Nombre guardado ✓'); }
      } }, 'Guardar nombre'));
    openSheet(box);
  }
  function editProduct(p) {
    var name = h('input', { type: 'text', placeholder: 'Ej. Caja, paleta, equipo…', maxlength: '40',
      value: p ? p.name : '' });
    var price = h('input', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0',
      placeholder: 'Ej. 2.50', value: p && p.kind !== 'amount' ? String(p.priceCents / 100) : '' });
    var kind = h('select', {},
      h('option', { value: 'qty' }, 'Por cantidad (precio fijo c/u)'),
      h('option', { value: 'amount' }, 'Por monto (escribo cuánto me tocó)'));
    kind.value = p && p.kind === 'amount' ? 'amount' : 'qty';
    var priceField = h('div', { class: 'field' }, h('label', { text: 'Te pagan (USD por cada uno)' }), price);
    function syncKind() { priceField.style.display = kind.value === 'amount' ? 'none' : ''; }
    kind.addEventListener('change', syncKind);
    var err = h('div', { class: 'err' });
    var box = h('div',
      h('h2', { text: p ? 'Editar producto' : 'Nuevo producto' }),
      h('div', { class: 'field' }, h('label', { text: 'Producto' }), name),
      h('div', { class: 'field' }, h('label', { text: '¿Cómo se apunta?' }), kind),
      priceField,
      err,
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn btn-ghost', onclick: openProducts }, 'Volver'),
        h('button', { class: 'btn', onclick: function () {
          var n = name.value.trim(), pr = parseNum(price.value);
          if (!n) { err.textContent = 'Escribe el nombre del producto.'; return; }
          if (kind.value !== 'amount' && !(pr > 0)) { err.textContent = 'Escribe cuánto te pagan, mayor a 0.'; return; }
          var cents = kind.value === 'amount' ? 0 : Math.round(pr * 100);
          if (p) { p.name = n; p.kind = kind.value; p.priceCents = cents; }
          else state.products.push({ id: uid(), name: n, kind: kind.value, priceCents: cents });
          save(); openProducts();
        } }, 'Guardar')
      )
    );
    syncKind();
    openSheet(box);
    setTimeout(function () { name.focus(); }, 60);
  }

  /* ---------- Inicio ---------- */
  load();
  render();
  /* Al pasar a segundo plano, siempre regresa a la ruleta. */
  function lockToWheel() {
    if (view !== 'wheel') { closeSheet(); view = 'wheel'; render(); }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') lockToWheel();
  });
  window.addEventListener('pagehide', lockToWheel);
  window.addEventListener('blur', function () {
    setTimeout(function () { if (!document.hasFocus()) lockToWheel(); }, 250);
  });
  var resizeT = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeT); resizeT = setTimeout(drawWheel, 120);
  });
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
