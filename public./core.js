/* Utilidades comunes: DOM seguro, formatos, API, modales y gráficos SVG. */
'use strict';
window.App = window.App || {};
(function (App) {
  // ---------- DOM (nunca se inserta HTML: todo es texto) ----------
  function h(tag, attrs) {
    var el = tag === 'svg' || (attrs && attrs.ns) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (k === 'ns' || v == null || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
  function svg(tag, attrs) { attrs = attrs || {}; attrs.ns = 1; var a = [tag, attrs]; for (var i = 2; i < arguments.length; i++) a.push(arguments[i]); return h.apply(null, a); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  // ---------- formatos ----------
  var nf = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
  var nf1 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  var fmt = {
    money: function (n) { return n == null ? '—' : (n < 0 ? '-$' : '$') + nf.format(Math.abs(Math.round(n))); },
    num: function (n) { return n == null ? '—' : nf.format(Math.round(n)); },
    // 434.388.113 → "$434,4 M"
    short: function (n) {
      if (n == null) return '—';
      var a = Math.abs(n), s = n < 0 ? '-' : '';
      if (a >= 1e9) return s + '$' + nf1.format(a / 1e9) + ' MM';
      if (a >= 1e6) return s + '$' + nf1.format(a / 1e6) + ' M';
      if (a >= 1e3) return s + '$' + nf.format(a / 1e3) + ' mil';
      return s + '$' + nf.format(a);
    },
    pct: function (x, d) { return x == null ? '—' : (x * 100).toFixed(d == null ? 0 : d).replace('.', ',') + '%'; },
    date: function (iso) { return iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '—'; },
    dm: function (iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7); },
    dt: function (iso) {
      if (!iso) return '—';
      return new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    },
    period: function (p) {
      var names = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
      return names[+p.slice(5, 7) - 1] + ' ' + p.slice(0, 4);
    },
    wd: function (iso) { return ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][new Date(iso + 'T00:00:00Z').getUTCDay()]; },
    days: function (n) { return (Math.round(n * 10) / 10).toString().replace('.', ','); },
  };
  var ROLE_LABEL = { dev: 'Desarrollador', admin: 'Administración', jefe: 'Jefe comercial', supervisor: 'Supervisor', vendedor: 'Vendedor' };

  // ---------- API ----------
  function api(method, path, body) {
    return fetch(path, {
      method: method, credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401 && path !== '/api/login' && App.onUnauthorized) App.onUnauthorized();
        if (!r.ok) { var e = new Error(data.error || 'Error ' + r.status); e.status = r.status; throw e; }
        return data;
      });
    });
  }

  // ---------- avisos y modales ----------
  function toast(msg, kind) {
    var box = document.getElementById('toasts');
    if (!box) { box = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.appendChild(box); }
    var t = h('div', { class: 'toast ' + (kind || '') }, msg);
    box.appendChild(t);
    setTimeout(function () { t.remove(); }, kind === 'err' ? 7000 : 3500);
  }
  function modal(title, content, actions) {
    var back = h('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    var box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('h3', null, title), h('button', { class: 'icon-btn', 'aria-label': 'Cerrar', onclick: function () { close(); } }, '×')),
      h('div', { class: 'modal-body' }, content),
      actions ? h('div', { class: 'modal-foot' }, actions) : null);
    back.appendChild(box);
    document.body.appendChild(back);
    var f = box.querySelector('input,select,textarea,button.primary'); if (f) f.focus();
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    function close() { document.removeEventListener('keydown', onKey); back.remove(); }
    return { close: close, el: box };
  }
  function busy(btn, promise) {
    btn.disabled = true;
    return promise.then(function (r) { btn.disabled = false; return r; }, function (e) { btn.disabled = false; throw e; });
  }

  // ---------- gráficos SVG ----------
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
    var m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return m * p;
  }
  function axisLabel(v) {
    if (v >= 1e9) return nf1.format(v / 1e9).replace(',0', '') + ' MM';
    if (v >= 1e6) return nf1.format(v / 1e6).replace(',0', '') + ' M';
    if (v >= 1e3) return nf.format(v / 1e3) + ' mil';
    return String(v);
  }

  // Acumulado real vs ruta ideal de la meta + proyección
  function progressChart(d) {
    var W = 720, H = 280, L = 52, R = 14, T = 14, B = 30;
    var days = d.calendar.days, n = days.length, totalW = d.calendar.totalW || 1;
    var meta = d.kpis.meta || 0, proj = d.kpis.proj || 0;
    var byDate = {}; d.daily.forEach(function (x) { byDate[x.date] = x.net; });
    var cum = 0, actual = [], ideal = [], cw = 0, lastIdx = -1, closedIdx = -1;
    days.forEach(function (day, i) {
      cw += day.w; ideal.push(meta > 0 ? meta * cw / totalW : null);
      if (day.date <= (d.calendar.lastDate || '0')) { cum += byDate[day.date] || 0; actual.push(cum); lastIdx = i; }
      if (d.calendar.closedDate && day.date <= d.calendar.closedDate) closedIdx = i;
    });
    var ymax = niceMax(Math.max(meta, proj, cum, 1) * 1.04);
    var x = function (i) { return L + (W - L - R) * (n === 1 ? 0 : i / (n - 1)); };
    var y = function (v) { return T + (H - T - B) * (1 - v / ymax); };
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': 'Venta acumulada del mes frente a la ruta de la meta y la proyección de cierre' });
    for (var t = 0; t <= 4; t++) {
      var v = ymax * t / 4;
      s.appendChild(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
      s.appendChild(svg('text', { x: L - 8, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, axisLabel(v)));
    }
    for (var i = 0; i < n; i += (n > 20 ? 3 : 2)) s.appendChild(svg('text', { x: x(i), y: H - 9, class: 'axis', 'text-anchor': 'middle' }, String(i + 1)));
    function path(pts, cls) {
      var dstr = pts.map(function (p, k) { return (k ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1); }).join(' ');
      return svg('path', { d: dstr, class: cls, fill: 'none' });
    }
    if (meta > 0) {
      s.appendChild(path(ideal.map(function (v, i) { return [i, v]; }), 'ln-ideal'));
      s.appendChild(svg('text', { x: W - R, y: y(meta) - 6, class: 'lbl-meta', 'text-anchor': 'end' }, 'Meta ' + fmt.short(meta)));
    }
    if (closedIdx >= 0 && d.calendar.remW > 0 && proj > 0) {
      var cn = 0; for (var k = 0; k <= closedIdx; k++) cn = actual[k] !== undefined ? actual[k] : cn;
      // el acumulado "cerrado" excluye el día parcial
      var closedCum = d.kpis.closedNet;
      s.appendChild(path([[closedIdx, closedCum], [n - 1, proj]], 'ln-proj'));
      s.appendChild(svg('circle', { cx: x(n - 1), cy: y(proj), r: 4.5, class: 'dot-proj' }, svg('title', null, 'Proyección de cierre: ' + fmt.money(proj))));
    }
    if (actual.length) {
      s.appendChild(path(actual.map(function (v, i) { return [i, v]; }), 'ln-actual'));
      s.appendChild(svg('circle', { cx: x(lastIdx), cy: y(cum), r: 4.5, class: 'dot-actual' }, svg('title', null, 'Acumulado a hoy: ' + fmt.money(cum))));
    }
    return s;
  }

  // Venta neta por día
  function dailyChart(d) {
    var W = 720, H = 240, L = 52, R = 14, T = 14, B = 30;
    var days = d.calendar.days, n = days.length;
    var byDate = {}; d.daily.forEach(function (x) { byDate[x.date] = x.net; });
    var vals = days.map(function (day) { return byDate[day.date] || 0; });
    var ymax = niceMax(Math.max.apply(null, vals.concat([d.kpis.avgDaily || 0, 1])) * 1.08);
    var slot = (W - L - R) / n, bw = Math.max(4, slot * 0.66);
    var y = function (v) { return T + (H - T - B) * (1 - v / ymax); };
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': 'Venta neta por día' });
    for (var t = 0; t <= 4; t++) {
      var v = ymax * t / 4;
      s.appendChild(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
      s.appendChild(svg('text', { x: L - 8, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, axisLabel(v)));
    }
    days.forEach(function (day, i) {
      var cx = L + slot * i + slot / 2;
      if (i % (n > 20 ? 3 : 2) === 0) s.appendChild(svg('text', { x: cx, y: H - 9, class: 'axis', 'text-anchor': 'middle' }, String(i + 1)));
      var v = vals[i];
      if (day.w === 0 && !v) s.appendChild(svg('rect', { x: cx - bw / 2, y: H - B - 3, width: bw, height: 3, class: 'bar-off' }, svg('title', null, fmt.dm(day.date) + ' · día no hábil')));
      if (!v) return;
      var partial = d.calendar.partialDay && day.date === d.calendar.lastDate;
      s.appendChild(svg('rect', { x: cx - bw / 2, y: y(Math.max(v, 0)), width: bw, height: Math.max(1, (H - B) - y(Math.max(v, 0))), rx: 2, class: partial ? 'bar bar-partial' : 'bar' },
        svg('title', null, fmt.wd(day.date) + ' ' + fmt.dm(day.date) + ' · ' + fmt.money(v) + (partial ? ' (día en curso)' : ''))));
    });
    if (d.kpis.avgDaily > 0) {
      s.appendChild(svg('line', { x1: L, x2: W - R, y1: y(d.kpis.avgDaily), y2: y(d.kpis.avgDaily), class: 'ln-avg' }));
      s.appendChild(svg('text', { x: W - R, y: y(d.kpis.avgDaily) - 5, class: 'lbl-avg', 'text-anchor': 'end' }, 'Promedio ' + fmt.short(d.kpis.avgDaily)));
    }
    return s;
  }

  // Venta por mes con marca de meta
  function monthlyChart(months) {
    var W = 720, H = 260, L = 52, R = 14, T = 14, B = 46, n = months.length;
    var ymax = niceMax(Math.max.apply(null, months.map(function (m) { return Math.max(m.net, m.meta || 0); }).concat([1])) * 1.1);
    var slot = (W - L - R) / Math.max(n, 1), bw = Math.min(54, Math.max(8, slot * 0.62));
    var y = function (v) { return T + (H - T - B) * (1 - v / ymax); };
    var short = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': 'Venta neta por mes y meta' });
    for (var t = 0; t <= 4; t++) {
      var v = ymax * t / 4;
      s.appendChild(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
      s.appendChild(svg('text', { x: L - 8, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, axisLabel(v)));
    }
    months.forEach(function (m, i) {
      var cx = L + slot * i + slot / 2;
      s.appendChild(svg('text', { x: cx, y: H - 26, class: 'axis', 'text-anchor': 'middle' }, short[+m.period.slice(5, 7) - 1]));
      if (i === 0 || m.period.slice(5, 7) === '01') s.appendChild(svg('text', { x: cx, y: H - 8, class: 'axis', 'text-anchor': 'middle' }, m.period.slice(0, 4)));
      s.appendChild(svg('rect', { x: cx - bw / 2, y: y(Math.max(m.net, 0)), width: bw, height: Math.max(1, (H - B) - y(Math.max(m.net, 0))), rx: 3, class: m.current ? 'bar bar-partial' : 'bar' },
        svg('title', null, fmt.period(m.period) + ' · ' + fmt.money(m.net) + (m.meta ? ' · meta ' + fmt.money(m.meta) : '') + (m.current ? ' (mes en curso)' : ''))));
      if (m.meta > 0) s.appendChild(svg('line', { x1: cx - bw / 2 - 5, x2: cx + bw / 2 + 5, y1: y(m.meta), y2: y(m.meta), class: 'meta-tick' }, svg('title', null, 'Meta ' + fmt.money(m.meta))));
    });
    return s;
  }

  // Barras horizontales simples (familias, marcas, concursos)
  function hbars(rows, labelKey, valueKey, total, fmtv) {
    var max = Math.max.apply(null, rows.map(function (r) { return r[valueKey]; }).concat([1]));
    return h('div', { class: 'hbars' }, rows.map(function (r) {
      return h('div', { class: 'hbar' },
        h('div', { class: 'hbar-top' }, h('span', { class: 'hbar-lbl' }, r[labelKey]), h('span', { class: 'hbar-val' }, (fmtv || fmt.short)(r[valueKey]), total ? h('em', null, ' · ' + fmt.pct(r[valueKey] / total)) : null)),
        h('div', { class: 'hbar-track' }, h('div', { class: 'hbar-fill', style: 'width:' + Math.max(1, r[valueKey] / max * 100) + '%' })));
    }));
  }

  function progress(ratio, cls) {
    var p = Math.max(0, Math.min(1, ratio || 0));
    return h('div', { class: 'meter ' + (cls || ''), role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(p * 100) },
      h('div', { class: 'meter-fill', style: 'width:' + (p * 100) + '%' }));
  }
  // color semántico según % de la meta proyectada
  function tone(ratio) { return ratio == null ? 'muted' : ratio >= 1 ? 'good' : ratio >= 0.9 ? 'warn' : 'bad'; }

  App.h = h; App.svg = svg; App.clear = clear; App.fmt = fmt; App.api = api; App.toast = toast; App.modal = modal; App.busy = busy;
  App.progressChart = progressChart; App.monthlyChart = monthlyChart; App.dailyChart = dailyChart; App.hbars = hbars; App.progress = progress; App.tone = tone; App.ROLE_LABEL = ROLE_LABEL;
})(window.App);
