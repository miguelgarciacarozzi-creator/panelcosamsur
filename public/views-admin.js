/* Pantallas de gestión: carga de ventas, metas, calendario, equipo, publicaciones, auditoría, sistema, cuenta. */
'use strict';
(function (App) {
  var h = App.h, fmt = App.fmt, api = App.api, ui = App.ui;
  var field = function (label, input, hint) { return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null); };
  var parseMoney = function (s) { var n = parseFloat(String(s).replace(/[^\d,-]/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n) : 0; };
  var toDate = function (s) { return s; };

  // ---------- Cargar ventas (uno o varios archivos) ----------
  function uploadView(root, hist) {
    App.clear(root);
    root.appendChild(hist
      ? ui.pageHead('Administración', 'Cargar historial de venta', 'Sube Excel o TXT (uno por mes, o varios meses por archivo) con las mismas columnas del ERP, desde enero 2025. Se leen en tu navegador y solo se envían totales; los meses ya cargados se reemplazan.')
      : ui.pageHead('Administración', 'Cargar venta diaria', 'Sube cada día el Excel o TXT de la venta del día (o varios días juntos). Se leen en tu navegador y solo se envían totales. Para meses anteriores usa Cargar historial.'));
    var cov = h('div');
    if (hist) {
      root.appendChild(cov);
      var drawCov = function () {
        api('GET', '/api/history').then(function (r) {
          var have = {}; r.months.forEach(function (m) { have[m.period] = m; });
          var cells = [], now = new Date(), endP = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
          for (var y = 2025, mo = 1; ; ) {
            var p = y + '-' + String(mo).padStart(2, '0'), m = have[p];
            cells.push(h('div', { class: 'cov-cell ' + (m ? 'ok' : 'miss') }, h('b', null, ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][mo - 1] + ' ' + y), h('span', null, m ? fmt.money(m.net) + ' · ' + m.days + ' días' : 'sin cargar')));
            if (p >= endP) break; mo++; if (mo > 12) { mo = 1; y++; }
          }
          App.clear(cov); cov.appendChild(h('div', { class: 'card' }, h('h3', null, 'Meses cargados'), h('div', { class: 'cov-grid' }, cells)));
        }).catch(function () { });
      };
      drawCov(); window.__drawCov = drawCov;
    } else {
      root.appendChild(cov);
      var loaded = null;
      var drawDays = function () {
        api('GET', '/api/loaded-days').then(function (r) {
          loaded = r;
          var cells = r.days.map(function (d) {
            var cls = d.lines != null ? 'ok' : d.w === 0 ? 'off' : d.date < r.today ? 'miss' : d.date === r.today ? 'today' : 'off';
            var sub = d.lines != null ? fmt.money(d.net) : d.w === 0 ? 'sin venta' : d.date < r.today ? 'falta cargar' : d.date === r.today ? 'hoy' : '';
            return h('div', { class: 'cov-cell small ' + cls }, h('b', null, fmt.wd(d.date).slice(0, 3) + ' ' + d.date.slice(8)), h('span', null, sub));
          });
          var nLoaded = r.days.filter(function (d) { return d.lines != null; }).length, nMiss = r.days.filter(function (d) { return d.lines == null && d.w > 0 && d.date < r.today; }).length;
          App.clear(cov);
          cov.appendChild(h('div', { class: 'card' }, h('h3', null, 'Venta diaria de ' + fmt.period(r.period)),
            h('p', { class: 'muted' }, nLoaded + ' días cargados' + (nMiss ? ' · ' + nMiss + ' por cargar' : ' · al día') + '. Cada día que subes se suma al mes; si subes un día otra vez, lo reemplaza. Al empezar un mes nuevo, el anterior queda solo en el Historial.'),
            h('div', { class: 'cov-grid days' }, cells)));
        }).catch(function () { });
      };
      drawDays(); window.__drawCov = drawDays; window.__loadedDays = function () { return loaded; };
    }
    var zone = h('div', { class: 'card dropzone', tabindex: 0 });
    var input = h('input', { type: 'file', accept: '.xlsx,.xls,.xlsm,.csv,.txt,.tsv,.dat', multiple: true, class: 'visually-hidden', id: 'file-in' });
    var out = h('div', { id: 'upload-out' });
    zone.appendChild(h('div', null, h('h3', null, 'Arrastra aquí uno o varios archivos de venta (Excel o TXT)'), h('p', { class: 'muted' }, 'o'), h('label', { class: 'btn primary', for: 'file-in' }, 'Elegir archivos'), input,
      h('p', { class: 'cell-sub' }, 'Columnas requeridas: TIDO, NUDO, ENDO, FEEMDO, KOFULIDO, NOKOFU, VALORNETO (más NOKOEN, NOKOFM, NOKOMR, NOKORU, NOZONA). ' + (hist ? 'Recomendado: un archivo por mes, de a 1 a 3 meses por vez.' : 'Sube el día cerrado; si el día está a medias, vuelve a subirlo completo después.'))));
    root.appendChild(zone); root.appendChild(out);
    zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
    zone.addEventListener('drop', function (e) { e.preventDefault(); zone.classList.remove('over'); addFiles(e.dataTransfer.files); });
    input.addEventListener('change', function () { addFiles(input.files); input.value = ''; });

    var items = [], parsing = false, publishing = false;

    function addFiles(list) {
      Array.prototype.forEach.call(list, function (f) { items.push({ file: f, status: 'cola', result: null, partial: false, msg: '' }); });
      render(); parseNext();
    }
    function parseNext() {
      if (parsing) return;
      var it = items.filter(function (x) { return x.status === 'cola'; })[0];
      if (!it) return;
      parsing = true; it.status = 'leyendo'; it.msg = 'Preparando…'; render();
      var isText = /\.(txt|csv|tsv|dat|prn)$/i.test(it.file.name);
      (isText ? Promise.resolve(null) : it.file.arrayBuffer()).then(function (buf) {
        var w = new Worker(isText ? 'parse-text.js' : 'parse-worker.js');
        var finish = function () { w.terminate(); parsing = false; render(); parseNext(); };
        w.onmessage = function (ev) {
          var m = ev.data;
          if (m.type === 'progress') { it.msg = m.text; render(); }
          else if (m.type === 'done') { it.result = m.result; dailyChecks(it.result); it.partial = !!m.result.summary.last_partial; it.status = 'listo'; finish(); }
          else if (m.type === 'error') { it.status = 'error'; it.msg = m.message; finish(); }
        };
        w.onerror = function (e) { it.status = 'error'; it.msg = e.message || 'Revisa que sea un archivo válido.'; finish(); };
        if (isText) w.postMessage({ file: it.file }); else w.postMessage({ buffer: buf }, [buf]);
      });
    }

    function dailyChecks(res) {
      var ld = !hist && window.__loadedDays && window.__loadedDays();
      if (!ld) return;
      var have = ld.days.filter(function (d) { return d.lines != null; }).map(function (d) { return d.lines; }).sort(function (a, b) { return a - b; });
      if (have.length < 3) return;
      var med = have[Math.floor(have.length / 2)];
      res.dates.forEach(function (d) {
        if (d.date.slice(0, 7) === ld.period && d.lines < med * 0.35) res.warnings.push('El día ' + d.date + ' trae ' + fmt.num(d.lines) + ' líneas y lo habitual del mes es ~' + fmt.num(med) + ': revisa que el archivo esté completo.');
      });
      var other = res.dates.filter(function (d) { return d.date.slice(0, 7) !== ld.period; }).length;
      if (other) res.warnings.push(other + ' días del archivo son de otro mes: quedarán guardados en el historial de ese mes.');
    }

    function render() {
      App.clear(out);
      if (!items.length) return;
      var ready = items.filter(function (x) { return x.status === 'listo'; });
      var list = h('div', { class: 'file-list' }, items.map(card));
      out.appendChild(list);
      if (ready.length || publishing) {
        var tot = ready.reduce(function (a, x) { return a + x.result.summary.net_total; }, 0);
        out.appendChild(h('div', { class: 'card' },
          h('p', null, h('b', null, ready.length + (ready.length === 1 ? ' archivo listo' : ' archivos listos')), ' · ' + fmt.money(tot) + ' netos en total. Los días de cada archivo reemplazan a los ya cargados; se publican en orden de fecha.'),
          h('div', { class: 'actions' },
            h('button', { class: 'btn primary', disabled: publishing || !ready.length || items.some(function (x) { return x.status === 'leyendo' || x.status === 'cola'; }), onclick: publishAll }, publishing ? 'Publicando…' : 'Publicar ' + (ready.length === 1 ? 'ventas' : ready.length + ' archivos')),
            h('button', { class: 'btn', disabled: publishing, onclick: function () { items = items.filter(function (x) { return x.status === 'publicado'; }); render(); } }, 'Limpiar'))));
      }
    }

    function card(it) {
      var tone = it.status === 'publicado' ? 'good' : it.status === 'error' ? 'bad' : it.status === 'listo' ? '' : 'muted';
      var kids = [h('h3', null, it.file.name, ui.chip(it.status === 'listo' ? 'listo' : it.status === 'publicando' ? 'publicando…' : it.status, tone))];
      if (it.status === 'leyendo' || it.status === 'publicando') kids.push(h('p', { class: 'cell-sub' }, h('span', { class: 'spin', style: 'display:inline-block;width:12px;height:12px;border-width:2px;vertical-align:-2px;margin-right:8px' }), it.msg));
      if (it.status === 'error') kids.push(h('p', { class: 'form-err' }, it.msg));
      if (it.status === 'publicado') kids.push(h('p', { class: 'ok-text' }, '✔ ' + it.msg));
      if (it.result && (it.status === 'listo' || it.status === 'publicando')) {
        var r = it.result, s = r.summary, last = r.dates[r.dates.length - 1];
        kids.push(h('p', null, h('b', null, fmt.money(s.net_total)), ' netos · ' + fmt.num(s.used) + ' líneas · ' + r.dates.length + ' días (' + fmt.date(r.dates[0].date) + ' al ' + fmt.date(last.date) + ') · ' + r.vendors.length + ' vendedores/canales · ' + fmt.num(r.clients.length) + ' clientes · notas de crédito ' + fmt.money(s.ncv_total)));
        if (r.warnings.length) kids.push(h('ul', { class: 'warn-text', style: 'padding-left:28px' }, r.warnings.map(function (w) { return h('li', null, w); })));
        kids.push(h('details', null, h('summary', null, 'Ver detalle por día'), h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
          h('thead', null, h('tr', null, h('th', null, 'Fecha'), h('th', { class: 'num' }, 'Líneas'), h('th', { class: 'num' }, 'Venta neta'))),
          h('tbody', null, r.dates.map(function (d) { return h('tr', null, h('td', null, fmt.wd(d.date) + ' ' + fmt.date(d.date) + (s.low_days.indexOf(d.date) >= 0 ? '  ⚠' : '')), h('td', { class: 'num' }, fmt.num(d.lines)), h('td', { class: 'num' }, fmt.money(d.net))); }))))));
        kids.push(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: it.partial, disabled: it.status !== 'listo', onchange: function (e) { it.partial = e.target.checked; } }),
          h('span', null, 'El último día (' + fmt.date(last.date) + ') está incompleto: no usarlo para el ritmo ni la proyección. Solo aplica si este archivo es el más reciente.')));
      }
      return h('div', { class: 'card file-card' }, kids);
    }

    function chunked(id, key, rows, size, step) {
      var i = 0;
      function next() {
        if (i >= rows.length) return Promise.resolve();
        var body = {}; body[key] = rows.slice(i, i + size); i += size;
        return api('POST', '/api/cargas/' + id + '/chunk', body).then(function () { step(Math.min(i, rows.length)); return next(); });
      }
      return next();
    }
    function publishOne(it) {
      var r = it.result, s = r.summary, cid, total = r.cd.length + r.fd.length + r.clients.length, done = 0;
      var step = function (n) { it.msg = 'Enviando datos… ' + Math.min(100, Math.round((done + n) / total * 100)) + '%'; render(); };
      it.status = 'publicando'; step(0);
      return api('POST', '/api/cargas', { filename: it.file.name, dates: r.dates.map(function (d) { return d.date; }), rows_src: s.rows, net_total: s.net_total, last_partial: it.partial })
        .then(function (c) {
          cid = c.id;
          return chunked(cid, 'cd', r.cd, 1500, step).then(function () { done += r.cd.length; return chunked(cid, 'fd', r.fd, 1500, step); })
            .then(function () { done += r.fd.length; return chunked(cid, 'clients', r.clients, 1500, step); })
            .then(function () { return api('POST', '/api/cargas/' + cid + '/chunk', { vendors: r.vendors }); });
        })
        .then(function () { it.msg = 'Publicando…'; render(); return api('POST', '/api/cargas/' + cid + '/publish'); })
        .then(function () { it.status = 'publicado'; it.msg = 'Publicado: ' + fmt.num(s.used) + ' líneas · ' + fmt.money(s.net_total) + ' · ' + r.dates.length + ' días'; it.result = null; })
        .catch(function (e) { if (cid) api('DELETE', '/api/cargas/' + cid).catch(function () { }); it.status = 'error'; it.msg = e.message; throw e; });
    }
    function publishAll() {
      var queue = items.filter(function (x) { return x.status === 'listo'; }).sort(function (a, b) { return a.result.dates[0].date < b.result.dates[0].date ? -1 : 1; });
      publishing = true; render();
      var p = Promise.resolve();
      queue.forEach(function (it) { p = p.then(function () { return publishOne(it); }); });
      p.then(function () {
        publishing = false; render();
        var lastPub = queue[queue.length - 1];
        App.toast('Ventas publicadas', 'ok'); if (window.__drawCov) window.__drawCov();
        out.appendChild(h('div', { class: 'card empty good' }, h('h3', null, '✔ Carga terminada'), h('p', null, queue.length + (queue.length === 1 ? ' archivo publicado.' : ' archivos publicados.')),
          h('div', { class: 'actions center' }, h('a', { class: 'btn primary', href: '#/resumen' }, 'Ver resumen'), h('a', { class: 'btn', href: '#/historial' }, 'Ver historial'), h('a', { class: 'btn', href: '#/equipo' }, 'Revisar equipo y vendedores nuevos'))));
      }).catch(function (e) { publishing = false; render(); App.toast(e.message, 'err'); });
    }
  }

  // ---------- Metas ----------
  function metasView(root) {
    ui.loading(root);
    var period = App.state.period || new Date().toISOString().slice(0, 7);
    return api('GET', '/api/metas?period=' + period).then(function (r) {
      App.clear(root);
      root.appendChild(ui.pageHead('Planificación', 'Metas de venta', 'Meta mensual neta por vendedor · ' + fmt.period(r.period)));
      var inputs = {}, totalEl = h('b', null, '');
      var recalc = function () { var t = 0; for (var k in inputs) t += parseMoney(inputs[k].value); totalEl.textContent = fmt.money(t); };
      function setVal(code, n) { if (inputs[code]) { inputs[code].value = n > 0 ? fmt.num(n) : ''; } }
      var growth = h('input', { type: 'number', value: 5, min: -50, max: 200, step: 1, class: 'mini' });
      var tools = h('div', { class: 'card tools' },
        h('div', null, h('b', null, 'Sugerir meta: '), 'venta de ' + fmt.period(r.prev_period) + ' + ', growth, ' %  ',
          h('button', { class: 'btn small', onclick: function () {
            var g = 1 + (parseFloat(growth.value) || 0) / 100;
            r.vendors.forEach(function (v) { if (v.prev_net > 0) setVal(v.code, Math.round(v.prev_net * g / 100000) * 100000); });
            recalc(); App.toast('Metas sugeridas aplicadas. Revísalas y guarda.');
          } }, 'Aplicar a todos')),
        h('button', { class: 'btn small', onclick: pasteModal }, 'Pegar desde Excel'));
      root.appendChild(tools);
      function row(v) {
        var inp = h('input', { type: 'text', inputmode: 'numeric', class: 'money-in', value: v.amount > 0 ? fmt.num(v.amount) : '', 'aria-label': 'Meta de ' + v.name,
          onblur: function () { var n = parseMoney(inp.value); inp.value = n > 0 ? fmt.num(n) : ''; recalc(); }, oninput: recalc });
        inputs[v.code] = inp;
        return h('tr', null, h('td', null, h('div', { class: 'cell-main' }, v.name), h('div', { class: 'cell-sub' }, v.code)), h('td', { class: 'num' }, fmt.money(v.prev_net)), h('td', { class: 'num' }, fmt.money(v.net)), h('td', { class: 'num' }, inp),
          h('td', { class: 'num' }, v.prev_net > 0 ? h('span', { class: 'cell-sub' }, 'vs mes ant. ' + fmt.pct(v.amount / v.prev_net)) : ''));
      }
      var field = r.vendors.filter(function (v) { return v.kind === 'vendedor'; }), other = r.vendors.filter(function (v) { return v.kind !== 'vendedor'; });
      root.appendChild(h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, h('th', null, 'Vendedor'), h('th', { class: 'num' }, 'Venta ' + fmt.period(r.prev_period).split(' ')[0].toLowerCase()), h('th', { class: 'num' }, 'Venta actual'), h('th', { class: 'num' }, 'Meta ' + fmt.period(r.period).split(' ')[0].toLowerCase()), h('th', null, ''))),
        h('tbody', null, field.map(row), other.length ? h('tr', { class: 'sep' }, h('td', { colspan: 5 }, 'Otros canales')) : null, other.map(row)))),
        h('div', { class: 'actions between' }, h('div', null, 'Meta total del período: ', totalEl),
          h('button', { class: 'btn primary', onclick: function (e) {
            var items = Object.keys(inputs).map(function (c) { return { vendor_code: c, amount: parseMoney(inputs[c].value) }; });
            App.busy(e.target, api('PUT', '/api/metas', { period: r.period, items: items })).then(function () { App.toast('Metas guardadas', 'ok'); }).catch(function (er) { App.toast(er.message, 'err'); });
          } }, 'Guardar metas'))));
      recalc();

      function pasteModal() {
        var ta = h('textarea', { rows: 10, placeholder: '001\t25000000\n002\t18.500.000\n…' });
        var m = App.modal('Pegar metas desde Excel', h('div', null, h('p', null, 'Pega dos columnas: código de vendedor y meta (se aceptan puntos, $ y tabulaciones).'), ta),
          h('button', { class: 'btn primary', onclick: function () {
            var unknown = [], n = 0;
            ta.value.split(/\r?\n/).forEach(function (line) {
              var p = line.trim().split(/[\t;]+|\s{2,}|\s(?=[\d$])/); if (p.length < 2) return;
              var code = p[0].trim(), val = parseMoney(p[p.length - 1]);
              if (inputs[code] !== undefined) { setVal(code, val); n++; } else if (code) unknown.push(code);
            });
            recalc(); m.close(); App.toast(n + ' metas pegadas' + (unknown.length ? ' · códigos desconocidos: ' + unknown.slice(0, 5).join(', ') : ''), unknown.length ? 'err' : 'ok');
          } }, 'Aplicar'));
      }
    }).catch(function (e) { ui.fail(root, e); });
  }

  // ---------- Calendario ----------
  function calendarView(root) {
    var period = App.state.period || new Date().toISOString().slice(0, 7);
    function shift(p, n) { var d = new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1)); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); }
    function draw() {
      ui.loading(root);
      return api('GET', '/api/calendar?period=' + period).then(function (r) {
        App.clear(root);
        var total = r.days.reduce(function (a, d) { return a + d.w; }, 0);
        root.appendChild(ui.pageHead('Planificación', 'Calendario comercial', 'Los días hábiles determinan el ritmo diario y la proyección de cierre.',
          h('div', { class: 'month-nav' }, h('button', { class: 'btn small', onclick: function () { period = shift(period, -1); draw(); } }, '‹'), h('b', null, fmt.period(period)), h('button', { class: 'btn small', onclick: function () { period = shift(period, 1); draw(); } }, '›'))));
        var grid = h('div', { class: 'cal' }, ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(function (d) { return h('div', { class: 'cal-h' }, d); }));
        var first = (new Date(r.days[0].date + 'T00:00:00Z').getUTCDay() + 6) % 7;
        for (var i = 0; i < first; i++) grid.appendChild(h('div', { class: 'cal-e' }));
        r.days.forEach(function (d) {
          var cls = 'cal-d' + (d.w === 0 ? ' off' : d.w < 1 ? ' half' : '') + (d.custom ? ' custom' : '');
          grid.appendChild(h('button', { class: cls, title: d.note || '', onclick: function () {
            var def = (new Date(d.date + 'T00:00:00Z').getUTCDay() === 0) ? 0 : 1;
            var next = d.w === 1 ? 0.5 : d.w === 0.5 ? 0 : 1;
            var isDefault = next === def && !d.note;
            api('PUT', '/api/calendar', { date: d.date, weight: isDefault ? null : next, note: next === 0 && def === 1 ? 'Feriado / sin venta' : next === 0.5 ? 'Medio día' : null }).then(draw).catch(function (e) { App.toast(e.message, 'err'); });
          } }, h('span', { class: 'cal-n' }, +d.date.slice(8)), h('span', { class: 'cal-w' }, d.w === 1 ? 'Hábil' : d.w === 0 ? 'No hábil' : fmt.days(d.w)), d.note ? h('span', { class: 'cal-note' }, d.note) : null));
        });
        root.appendChild(h('div', { class: 'card' }, grid, h('p', { class: 'hint' }, 'Toca un día para alternar: hábil (1) → medio día (0,5) → no hábil (0). Por defecto lunes a sábado son hábiles y el domingo no.'),
          h('p', null, h('b', null, fmt.days(total)), ' días hábiles equivalentes en ' + fmt.period(period))));
        var d = h('input', { type: 'date', value: r.closed_through || '' });
        root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Último día cerrado'),
          h('p', { class: 'muted' }, 'La proyección usa solo los días cerrados. Al publicar un Excel se calcula solo (si marcas el último día como incompleto, queda cerrado el día anterior); aquí puedes corregirlo.'),
          h('div', { class: 'actions' }, d, h('button', { class: 'btn', onclick: function () { if (!d.value) return; api('PUT', '/api/closed-through', { date: d.value }).then(function () { App.toast('Guardado', 'ok'); }).catch(function (e) { App.toast(e.message, 'err'); }); } }, 'Guardar'))));
      }).catch(function (e) { ui.fail(root, e); });
    }
    return draw();
  }

  // ---------- Equipo ----------
  function credentialsModal(title, list) {
    var text = list.map(function (u) { return [u.name || '', u.username, u.password].join('\t'); }).join('\n');
    App.modal(title, h('div', null,
      h('p', { class: 'warn-text' }, 'Guarda estas claves ahora: por seguridad no se vuelven a mostrar. Cada persona puede cambiarla en «Mi cuenta».'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('thead', null, h('tr', null, h('th', null, 'Nombre'), h('th', null, 'Usuario'), h('th', null, 'Clave'))),
        h('tbody', null, list.map(function (u) { return h('tr', null, h('td', null, u.name || ''), h('td', { class: 'mono' }, u.username), h('td', { class: 'mono' }, u.password)); }))))),
      h('button', { class: 'btn primary', onclick: function (e) { navigator.clipboard.writeText(text).then(function () { e.target.textContent = 'Copiado ✔'; }, function () { App.toast('No se pudo copiar', 'err'); }); } }, 'Copiar tabla'));
  }


  // ---------- Cartera de clientes (maestra del ERP) ----------
  function masterView(root) {
    App.clear(root);
    root.appendChild(ui.pageHead('Administración', 'Cartera de clientes', 'Sube la «Cartera de clientes» exportada del ERP (CSV). Define de qué vendedor es cada cliente: con eso la venta de WEB, OFI, ADM y otros canales pasa al vendedor dueño del cliente.'));
    var box = h('div'), up = h('div');
    root.appendChild(up); root.appendChild(box);

    function draw() {
      api('GET', '/api/master').then(function (m) {
        App.clear(box);
        if (!m.total) { box.appendChild(h('div', { class: 'card' }, h('p', { class: 'hint warn' }, 'Todavía no hay maestra cargada: las ventas de canales siguen apareciendo como «Otros canales».'))); return; }
        var real = m.vendors.filter(function (v) { return /^\d{3}$/.test(v.code) && v.code !== '900'; });
        var other = m.vendors.filter(function (v) { return real.indexOf(v) < 0; });
        var sumR = real.reduce(function (a, v) { return a + v.total; }, 0);
        box.appendChild(h('div', { class: 'card' },
          h('h3', null, 'Maestra vigente'),
          h('p', null, fmt.num(m.total) + ' clientes (' + fmt.num(m.activos) + ' no bloqueados) · ' + fmt.num(sumR) + ' con vendedor de terreno · actualizada ' + (m.updated_at ? fmt.dt(m.updated_at) : '—')),
          h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: function (e) { applyAll(e.target); } }, 'Reasignar ventas ya cargadas'),
            h('span', { class: 'hint' }, 'Mueve al vendedor correcto la venta de canales de todos los meses cargados (se puede repetir sin problema).')),
          h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
            h('thead', null, h('tr', null, ['Vendedor', 'Código', 'Clientes en cartera', 'No bloqueados'].map(function (x, i) { return h('th', { class: i > 1 ? 'num' : '' }, x); }))),
            h('tbody', null, real.map(function (v) { return h('tr', null, h('td', null, v.name || '—'), h('td', { class: 'mono' }, v.code), h('td', { class: 'num' }, fmt.num(v.total)), h('td', { class: 'num' }, fmt.num(v.activos))); }),
              other.length ? h('tr', { class: 'sep' }, h('td', { colspan: 4 }, 'Sin vendedor de terreno')) : null,
              other.map(function (v) { return h('tr', null, h('td', null, v.name || (v.code === '900' ? 'Clientes inactivos / sin vendedor' : '—')), h('td', { class: 'mono' }, v.code || '—'), h('td', { class: 'num' }, fmt.num(v.total)), h('td', { class: 'num' }, fmt.num(v.activos))); })))),
          h('p', { class: 'hint' }, 'El código 900 agrupa clientes inactivos: su venta no se traspasa a ningún vendedor.')));
      }).catch(function (e) { App.toast(e.message, 'err'); });
    }

    function applyAll(btn) {
      btn.disabled = true;
      var status = h('p', { class: 'hint' }, 'Buscando meses cargados…');
      box.insertBefore(status, box.firstChild);
      api('GET', '/api/history').then(function (r) {
        var periods = r.months.map(function (x) { return x.period; }).sort(), i = 0, moved = 0, net = 0;
        (function next() {
          if (i >= periods.length) { status.textContent = 'Listo: ' + fmt.num(moved) + ' registros pasaron a su vendedor (' + fmt.money(net) + ').'; btn.disabled = false; return; }
          status.textContent = 'Reasignando ' + periods[i] + ' (' + (i + 1) + ' de ' + periods.length + ')…';
          api('POST', '/api/master/remap', { period: periods[i] }).then(function (x) { moved += x.moved; net += x.net; i++; next(); })
            .catch(function (e) { status.textContent = 'Error en ' + periods[i] + ': ' + e.message; btn.disabled = false; });
        })();
      }).catch(function (e) { status.textContent = e.message; btn.disabled = false; });
    }

    var status = h('p', { class: 'hint' });
    var file = h('input', { type: 'file', accept: '.csv,.txt,.tsv', class: 'visually-hidden', id: 'master-in', onchange: function () { if (file.files[0]) start(file.files[0]); } });
    up.appendChild(h('div', { class: 'card' }, h('h3', null, 'Subir cartera de clientes'), h('label', { class: 'btn primary', for: 'master-in' }, 'Elegir archivo CSV'), file, status));

    function start(f) {
      status.className = 'hint'; status.textContent = 'Leyendo ' + f.name + '…';
      f.arrayBuffer().then(function (buffer) {
        var w = new Worker('parse-master.js');
        w.onmessage = function (ev) {
          var d = ev.data;
          if (d.type === 'progress') status.textContent = d.text;
          else if (d.type === 'error') { status.className = 'hint warn'; status.textContent = d.message; w.terminate(); }
          else if (d.type === 'done') { w.terminate(); send(d.result); }
        };
        w.postMessage({ buffer: buffer }, [buffer]);
      });
    }
    function send(r) {
      var rows = r.rows, i = 0, size = 1500;
      (function next() {
        var part = rows.slice(i, i + size), last = i + size >= rows.length;
        status.textContent = 'Enviando clientes… ' + Math.min(i + size, rows.length) + ' de ' + rows.length;
        api('POST', '/api/master', { reset: i === 0, rows: part, done: last, total: rows.length }).then(function () {
          i += size;
          if (!last) return next();
          status.className = 'hint ok-text';
          status.textContent = '✔ Maestra cargada: ' + fmt.num(rows.length) + ' clientes (' + fmt.num(r.withOwner) + ' con vendedor de terreno). Ahora pulsa «Reasignar ventas ya cargadas».';
          draw();
        }).catch(function (e) { status.className = 'hint warn'; status.textContent = e.message; });
      })();
    }
    draw();
  }

  // ---------- Importar equipo comercial ----------
  function importTeamModal(done) {
    var status = h('p', { class: 'hint' }), create = h('input', { type: 'checkbox', checked: true });
    var file = h('input', { type: 'file', accept: '.xlsx,.xls,.xlsm', class: 'visually-hidden', id: 'team-in', onchange: function () { status.textContent = file.files[0] ? file.files[0].name : ''; } });
    var btn = h('button', { class: 'btn primary', onclick: function () {
      if (!file.files[0]) { App.toast('Elige la plantilla de equipo comercial', 'err'); return; }
      btn.disabled = true; status.textContent = 'Leyendo plantilla…';
      file.files[0].arrayBuffer().then(function (buffer) {
        var w = new Worker('parse-team.js');
        w.onmessage = function (ev) {
          var d = ev.data; w.terminate();
          if (d.type === 'error') { status.className = 'hint warn'; status.textContent = d.message; btn.disabled = false; return; }
          status.textContent = 'Importando ' + d.result.rows.length + ' filas…';
          api('POST', '/api/team/import', { rows: d.result.rows, create_users: create.checked }).then(function (r) {
            m.close();
            if (r.created.length) credentialsModal('Equipo importado: accesos creados', r.created);
            else App.toast('Equipo importado: ' + r.vendors + ' vendedores', 'ok');
            if (r.notes && r.notes.length) App.toast(r.notes[0], 'err');
            done();
          }).catch(function (e) { status.className = 'hint warn'; status.textContent = e.message; btn.disabled = false; });
        };
        w.postMessage({ buffer: buffer }, [buffer]);
      });
    } }, 'Importar');
    var m = App.modal('Importar equipo comercial', h('div', null,
      h('p', { class: 'muted' }, 'Sube la plantilla EQUIPO_COMERCIAL (Excel). Se actualizan nombre, zona, supervisor y estado de cada vendedor.'),
      h('div', { class: 'field' }, h('label', { class: 'btn', for: 'team-in' }, 'Elegir plantilla Excel'), file),
      h('label', { class: 'check' }, create, h('span', null, 'Crear usuarios que falten (supervisores, jefe y vendedores) con clave temporal')),
      status), btn);
  }

  function teamView(root) {
    ui.loading(root);
    var tab = 'vendedores';
    return api('GET', '/api/team').then(function (t) {
      var edit = App.state.me.can.team_edit;
      var sups = t.users.filter(function (u) { return u.role === 'supervisor' && u.active; });
      function draw() {
        App.clear(root);
        root.appendChild(ui.pageHead('Administración', 'Equipo comercial', edit ? 'Asigna supervisores, crea usuarios y reinicia claves.' : 'Vista de solo lectura.',
          edit ? h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: function () { importTeamModal(reload); } }, 'Importar equipo (Excel)'), h('button', { class: 'btn primary', onclick: function () { newUser(); } }, '+ Nuevo usuario')) : null));
        root.appendChild(h('div', { class: 'tabs' }, [['vendedores', 'Vendedores y canales'], ['supervisores', 'Supervisores y equipos'], ['usuarios', 'Usuarios y accesos']].map(function (k) { return h('button', { class: 'tab' + (tab === k[0] ? ' on' : ''), onclick: function () { tab = k[0]; draw(); } }, k[1]); })));
        root.appendChild(tab === 'vendedores' ? vendorsTab() : tab === 'supervisores' ? supervisorsTab() : usersTab());
      }
      function reload() { api('GET', '/api/team').then(function (n) { t = n; sups = t.users.filter(function (u) { return u.role === 'supervisor' && u.active; }); draw(); }); }
      function vendorsTab() {
        var pending = t.vendors.filter(function (v) { return v.kind === 'vendedor' && v.active && !v.user_id; }).length;
        var rows = t.vendors.map(function (v) {
          var kind = h('select', { disabled: !edit }, ['vendedor', 'canal'].map(function (k) { return h('option', { value: k, selected: v.kind === k }, k === 'vendedor' ? 'Vendedor' : 'Canal'); }));
          var sup = h('select', { disabled: !edit || v.kind !== 'vendedor' }, h('option', { value: '' }, '— sin supervisor —'), sups.map(function (s) { return h('option', { value: s.id, selected: v.supervisor_id === s.id }, s.name); }));
          var act = h('input', { type: 'checkbox', checked: !!v.active, disabled: !edit, 'aria-label': 'Activo' });
          var save = function () { api('PUT', '/api/vendors/' + encodeURIComponent(v.code), { kind: kind.value, supervisor_id: sup.value || null, active: act.checked }).then(function () { App.toast('Guardado', 'ok'); reload(); }).catch(function (e) { App.toast(e.message, 'err'); }); };
          [kind, sup, act].forEach(function (el) { el.addEventListener('change', save); });
          return h('tr', null, h('td', { class: 'mono' }, v.code), h('td', null, v.name), h('td', null, v.zone || '—'), h('td', null, kind), h('td', null, sup), h('td', null, act),
            h('td', null, v.username ? h('span', { class: 'mono' }, v.username) : (edit && v.kind === 'vendedor' ? h('button', { class: 'btn small', onclick: function () {
              api('POST', '/api/users', { username: 'v' + v.code.toLowerCase(), name: v.name, role: 'vendedor', vendor_code: v.code }).then(function (u) { credentialsModal('Usuario creado', [u]); reload(); }).catch(function (e) { App.toast(e.message, 'err'); });
            } }, 'Crear acceso') : h('span', { class: 'muted' }, '—'))));
        });
        return h('div', { class: 'card' },
          edit && pending ? h('div', { class: 'actions between' }, h('p', { class: 'hint warn' }, pending + ' vendedores no tienen acceso todavía.'), h('button', { class: 'btn', onclick: function (e) {
            App.busy(e.target, api('POST', '/api/users/bulk-vendors')).then(function (r) { credentialsModal('Accesos creados para vendedores', r.created); reload(); }).catch(function (er) { App.toast(er.message, 'err'); });
          } }, 'Crear accesos para todos')) : null,
          h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('thead', null, h('tr', null, ['Código', 'Nombre', 'Zona', 'Tipo', 'Supervisor', 'Activo', 'Acceso'].map(function (x) { return h('th', null, x); }))), h('tbody', null, rows))),
          h('p', { class: 'hint' }, 'Tipo «Canal» es para ventas que no son de un vendedor de terreno (ecommerce, oficina, etc.): suman al total de la empresa pero no entran a rankings ni concursos.'));
      }
      function supervisorsTab() {
        var allV = t.vendors.filter(function (v) { return v.kind === 'vendedor' && v.active; });
        var none = allV.filter(function (v) { return !v.supervisor_id; });
        var sections = sups.map(function (sp) {
          var mine = allV.filter(function (v) { return v.supervisor_id === sp.id; });
          return h('div', { class: 'sup-card' },
            h('div', null, h('div', { class: 'cell-main' }, sp.name), h('div', { class: 'cell-sub' }, 'usuario ' + sp.username + ' · ' + mine.length + ' vendedores a cargo'),
              mine.length ? h('div', { class: 'pill-list' }, mine.map(function (v) { return h('span', null, v.name); })) : h('p', { class: 'hint warn' }, 'Todavía no tiene vendedores asignados.')),
            edit ? h('button', { class: 'btn', onclick: function () { pickVendors(sp, allV); } }, 'Elegir vendedores') : null);
        });
        return h('div', { class: 'card' },
          h('div', { class: 'actions between' }, h('p', { class: 'muted' }, 'Cada supervisor ve solo a los vendedores que le asignes aquí. Un vendedor puede tener un solo supervisor.'),
            edit ? h('button', { class: 'btn', onclick: function () { newUser('supervisor'); } }, '+ Nuevo supervisor') : null),
          sups.length ? sections : h('p', { class: 'hint warn' }, 'Aún no hay supervisores. Crea el primero con «+ Nuevo supervisor».'),
          none.length ? h('p', { class: 'hint warn' }, none.length + ' vendedores sin supervisor: ' + none.map(function (v) { return v.name; }).join(', ') + '.') : (sups.length ? h('p', { class: 'ok-text' }, '✔ Todos los vendedores tienen supervisor.') : null));
      }
      function pickVendors(sp, allV) {
        var boxes = allV.map(function (v) {
          var cb = h('input', { type: 'checkbox', checked: v.supervisor_id === sp.id, value: v.code });
          var other = v.supervisor_id && v.supervisor_id !== sp.id ? (t.users.filter(function (u) { return u.id === v.supervisor_id; })[0] || {}).name : null;
          return h('label', { class: 'check' }, cb, h('span', null, v.name, ' ', h('small', null, v.code + (other ? ' · hoy con ' + other : ''))));
        });
        var m = App.modal('Vendedores de ' + sp.name, h('div', null, h('p', { class: 'muted' }, 'Marca los vendedores que verá este supervisor. Si marcas uno que hoy tiene otro supervisor, se mueve a este.'), h('div', { class: 'pick-list' }, boxes)),
          h('button', { class: 'btn primary', onclick: function () {
            var codes = boxes.map(function (b) { return b.querySelector('input'); }).filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
            api('PUT', '/api/supervisors/' + sp.id + '/vendors', { codes: codes }).then(function () { m.close(); App.toast('Equipo guardado (' + codes.length + ' vendedores)', 'ok'); reload(); }).catch(function (e) { App.toast(e.message, 'err'); });
          } }, 'Guardar equipo'));
      }
      function usersTab() {
        var rows = t.users.map(function (u) {
          return h('tr', null, h('td', null, u.name), h('td', { class: 'mono' }, u.username), h('td', null, App.ROLE_LABEL[u.role] + (u.vendor_code ? ' · ' + u.vendor_code : '')), h('td', null, u.active ? ui.chip('Activo', 'good') : ui.chip('Inactivo', 'muted')),
            h('td', null, u.last_login ? fmt.dt(u.last_login) : 'Nunca'),
            h('td', { class: 'row-actions' }, edit ? [
              h('button', { class: 'btn small', onclick: function () { editUser(u); } }, 'Editar'),
              h('button', { class: 'btn small', onclick: function () { if (confirm('¿Reiniciar la clave de ' + u.name + '?')) api('POST', '/api/users/' + u.id + '/reset').then(function (r) { credentialsModal('Clave reiniciada', [{ name: u.name, username: r.username, password: r.password }]); }).catch(function (e) { App.toast(e.message, 'err'); }); } }, 'Reiniciar clave'),
              App.state.me.can.view_as && u.active && u.id !== App.state.me.real.id && u.role !== 'dev' ? h('button', { class: 'btn small', onclick: function () { api('POST', '/api/view-as', { user_id: u.id }).then(function () { location.hash = '#/resumen'; location.reload(); }); } }, 'Ver como') : null] : null));
        });
        return h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('thead', null, h('tr', null, ['Nombre', 'Usuario', 'Rol', 'Estado', 'Último ingreso', ''].map(function (x) { return h('th', null, x); }))), h('tbody', null, rows))));
      }
      function roleOptions(cur) { var r = ['admin', 'jefe', 'supervisor', 'vendedor']; if (App.state.me.real.role === 'dev') r.unshift('dev'); return r.map(function (k) { return h('option', { value: k, selected: cur === k }, App.ROLE_LABEL[k]); }); }
      function newUser(presetRole) {
        var name = h('input', { type: 'text' }), user = h('input', { type: 'text', placeholder: 'ej: jperez' }), role = h('select', null, roleOptions(typeof presetRole === 'string' ? presetRole : 'supervisor'));
        var vend = h('select', null, t.vendors.filter(function (v) { return v.kind === 'vendedor'; }).map(function (v) { return h('option', { value: v.code }, v.code + ' · ' + v.name); }));
        var vf = field('Vendedor asociado', vend); vf.classList.add('hidden');
        role.addEventListener('change', function () { vf.classList.toggle('hidden', role.value !== 'vendedor'); });
        var pass = h('input', { type: 'text', placeholder: 'dejar vacío para generar una' });
        var m = App.modal('Nuevo usuario', h('div', { class: 'form' }, field('Nombre', name), field('Usuario', user), field('Rol', role), vf, field('Clave inicial', pass)),
          h('button', { class: 'btn primary', onclick: function () {
            api('POST', '/api/users', { name: name.value, username: user.value, role: role.value, vendor_code: vend.value, password: pass.value || undefined })
              .then(function (u) { m.close(); credentialsModal('Usuario creado', [u]); reload(); }).catch(function (e) { App.toast(e.message, 'err'); });
          } }, 'Crear'));
      }
      function editUser(u) {
        var name = h('input', { type: 'text', value: u.name }), role = h('select', null, roleOptions(u.role)), act = h('input', { type: 'checkbox', checked: u.active });
        var vend = h('select', null, t.vendors.filter(function (v) { return v.kind === 'vendedor'; }).map(function (v) { return h('option', { value: v.code, selected: v.code === u.vendor_code }, v.code + ' · ' + v.name); }));
        var m = App.modal('Editar ' + u.username, h('div', { class: 'form' }, field('Nombre', name), field('Rol', role), field('Vendedor asociado (si es vendedor)', vend), h('label', { class: 'check' }, act, h('span', null, 'Usuario activo'))),
          h('button', { class: 'btn primary', onclick: function () {
            api('PUT', '/api/users/' + u.id, { name: name.value, role: role.value, vendor_code: vend.value, active: act.checked }).then(function () { m.close(); App.toast('Guardado', 'ok'); reload(); }).catch(function (e) { App.toast(e.message, 'err'); });
          } }, 'Guardar'));
      }
      draw();
    }).catch(function (e) { ui.fail(root, e); });
  }

  // ---------- Publicaciones y auditoría ----------
  function cargasView(root) {
    ui.loading(root);
    return api('GET', '/api/cargas').then(function (r) {
      App.clear(root);
      root.appendChild(ui.pageHead('Administración', 'Publicaciones', 'Historial de cargas de venta publicadas.'));
      root.appendChild(h('div', { class: 'card' }, r.cargas.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
        h('thead', null, h('tr', null, ['#', 'Publicada', 'Por', 'Archivo', 'Período de datos', 'Líneas', 'Venta neta'].map(function (x, i) { return h('th', { class: i > 4 ? 'num' : '' }, x); }))),
        h('tbody', null, r.cargas.map(function (c) { return h('tr', null, h('td', null, c.id), h('td', null, fmt.dt(c.uploaded_at)), h('td', null, c.uploaded_by), h('td', null, c.filename), h('td', null, fmt.date(c.date_from) + ' → ' + fmt.date(c.date_to)), h('td', { class: 'num' }, fmt.num(c.rows_src)), h('td', { class: 'num' }, fmt.money(c.net_total))); }))))
        : h('p', { class: 'muted' }, 'Todavía no hay cargas.')));
    }).catch(function (e) { ui.fail(root, e); });
  }
  function auditView(root) {
    ui.loading(root);
    return api('GET', '/api/audit').then(function (r) {
      App.clear(root);
      root.appendChild(ui.pageHead('Administración', 'Auditoría', 'Últimas 300 acciones registradas.'));
      root.appendChild(h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
        h('thead', null, h('tr', null, ['Fecha', 'Usuario', 'Acción', 'Detalle'].map(function (x) { return h('th', null, x); }))),
        h('tbody', null, r.rows.map(function (a) { return h('tr', null, h('td', null, fmt.dt(a.at)), h('td', { class: 'mono' }, a.username || '—'), h('td', null, a.action), h('td', null, a.detail || '')); }))))));
    }).catch(function (e) { ui.fail(root, e); });
  }

  // ---------- Sistema (desarrollador) ----------
  function systemView(root) {
    ui.loading(root);
    return api('GET', '/api/system').then(function (s) {
      App.clear(root);
      root.appendChild(ui.pageHead('Panel de desarrollador', 'Sistema', 'Estado de la plataforma y calidad de los datos.'));
      var labels = { users: 'Usuarios', vendors: 'Vendedores/canales', clients: 'Clientes', sales_cd: 'Filas venta·cliente', sales_fd: 'Filas venta·familia', sales_vd: 'Filas resumen diario', cargas: 'Cargas', contests: 'Concursos', sessions: 'Sesiones', audit: 'Eventos de auditoría' };
      root.appendChild(h('section', { class: 'kpis auto' }, Object.keys(labels).map(function (k) { return h('div', { class: 'card kpi' }, h('p', { class: 'kpi-label' }, labels[k]), h('p', { class: 'kpi-value' }, fmt.num(s.counts[k]))); })));
      function list(title, items, okText) {
        return h('div', { class: 'card' }, h('h3', null, title), items.length ? h('ul', { class: 'plain' }, items.map(function (i) { return h('li', null, i); })) : h('p', { class: 'ok-text' }, '✔ ' + okText));
      }
      root.appendChild(h('section', { class: 'grid-3' },
        list('Vendedores sin supervisor', s.unassigned.map(function (v) { return v.code + ' · ' + v.name; }), 'Todos tienen supervisor'),
        list('Vendedores sin acceso', s.noUser.map(function (v) { return v.code + ' · ' + v.name; }), 'Todos tienen acceso'),
        list('Metas pendientes', s.noMeta ? [s.noMeta + ' vendedores sin meta en el último período'] : [], 'Todos tienen meta')));
      root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Datos cargados'),
        h('p', { class: 'muted' }, 'Rango: ' + (s.range && s.range.a ? fmt.date(s.range.a) + ' → ' + fmt.date(s.range.b) : 'sin datos') + ' · Último día cerrado: ' + (s.closed_through ? fmt.date(s.closed_through) : '—') + ' · Iteraciones PBKDF2: ' + s.iter),
        h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('thead', null, h('tr', null, h('th', null, 'Fecha'), h('th', { class: 'num' }, 'Líneas'), h('th', { class: 'num' }, 'Venta neta'))),
          h('tbody', null, s.days.map(function (d) { return h('tr', null, h('td', null, fmt.wd(d.date) + ' ' + fmt.date(d.date)), h('td', { class: 'num' }, fmt.num(d.lines)), h('td', { class: 'num' }, fmt.money(d.net))); }))))));
    }).catch(function (e) { ui.fail(root, e); });
  }

  // ---------- Datos de la empresa ----------
  function companyView(root) {
    App.clear(root);
    var b = App.state.brand || {};
    var f = {
      company: h('input', { type: 'text', maxlength: 80, value: b.company || '', placeholder: 'Ej. Distribuidora Costa Sur SpA' }),
      rut: h('input', { type: 'text', maxlength: 20, value: b.rut || '', placeholder: 'Ej. 76.123.456-7' }),
      address: h('input', { type: 'text', maxlength: 160, value: b.address || '', placeholder: 'Calle, número, ciudad' }),
      title: h('input', { type: 'text', maxlength: 60, value: b.title || '', placeholder: 'Ej. Panel de ventas diario' }),
    };
    root.appendChild(ui.pageHead('Administración', 'Datos de la empresa', 'Aparecen en el menú y en la pantalla de ingreso.'));
    root.appendChild(h('form', { class: 'card form narrow', onsubmit: function (e) {
      e.preventDefault();
      api('PUT', '/api/branding', { company: f.company.value, rut: f.rut.value, address: f.address.value, title: f.title.value }).then(function (nb) {
        App.applyBrand(nb); App.toast('Datos guardados', 'ok'); location.reload();
      }).catch(function (er) { App.toast(er.message, 'err'); });
    } }, field('Nombre de la empresa', f.company), field('RUT', f.rut), field('Dirección', f.address), field('Título del panel', f.title),
      h('p', { class: 'muted' }, 'La plataforma siempre muestra «Plataforma creada por CRMC» en un lugar discreto.'),
      h('button', { class: 'btn primary', type: 'submit' }, 'Guardar')));
  }

  // ---------- Mi cuenta ----------
  function accountView(root) {
    App.clear(root);
    var me = App.state.me, cur = h('input', { type: 'password', autocomplete: 'current-password' }), n1 = h('input', { type: 'password', autocomplete: 'new-password' }), n2 = h('input', { type: 'password', autocomplete: 'new-password' });
    root.appendChild(ui.pageHead('Mi cuenta', me.user.name, App.ROLE_LABEL[me.user.role] + ' · usuario ' + me.user.username));
    root.appendChild(h('form', { class: 'card form narrow', onsubmit: function (e) {
      e.preventDefault();
      if (n1.value !== n2.value) return App.toast('Las claves nuevas no coinciden', 'err');
      api('POST', '/api/password', { current: cur.value, next: n1.value }).then(function () { App.toast('Clave actualizada', 'ok'); cur.value = n1.value = n2.value = ''; }).catch(function (er) { App.toast(er.message, 'err'); });
    } }, h('h3', null, 'Cambiar clave'), field('Clave actual', cur), field('Clave nueva (mínimo 6 caracteres)', n1), field('Repite la clave nueva', n2), h('button', { class: 'btn primary', type: 'submit' }, 'Guardar')));
  }

  // ---------- Formulario de concursos ----------
  App.contestForm = function (c, done) {
    c = c || { name: '', description: '', metric: 'net', filter: '', start_date: (App.state.period || '2026-12') + '-01', end_date: '', target: '', prize: '', sellers_see_ranking: 0, active: 1 };
    var f = {
      name: h('input', { type: 'text', value: c.name }), description: h('textarea', { rows: 2 }, c.description || ''),
      metric: h('select', null, [['net', 'Venta neta'], ['avance', '% de avance de la meta mensual'], ['clients', 'Clientes con compra'], ['family', 'Venta de una familia (ej. PASTAS)'], ['brand', 'Venta de una marca (ej. COSTA)']].map(function (o) { return h('option', { value: o[0], selected: c.metric === o[0] }, o[1]); })),
      filter: h('input', { type: 'text', value: c.filter || '', placeholder: 'Nombre exacto como en el ERP' }),
      start: h('input', { type: 'date', value: c.start_date }), end: h('input', { type: 'date', value: c.end_date }),
      target: h('input', { type: 'text', inputmode: 'decimal', value: c.target || '', placeholder: 'opcional' }), prize: h('input', { type: 'text', value: c.prize || '' }),
      see: h('input', { type: 'checkbox', checked: !!c.sellers_see_ranking }), active: h('input', { type: 'checkbox', checked: c.active !== 0 }),
    };
    var ff = field('Familia o marca', f.filter); var sync = function () { ff.classList.toggle('hidden', f.metric.value !== 'family' && f.metric.value !== 'brand'); }; f.metric.addEventListener('change', sync); sync();
    var actions = [h('button', { class: 'btn primary', onclick: function () {
      var body = { name: f.name.value, description: f.description.value, metric: f.metric.value, filter: f.filter.value, start_date: f.start.value, end_date: f.end.value, target: f.target.value === '' ? null : (f.metric.value === 'avance' && parseFloat(f.target.value) > 5 ? parseFloat(f.target.value) / 100 : parseMoney2(f.target.value)), prize: f.prize.value, sellers_see_ranking: f.see.checked, active: f.active.checked };
      api(c.id ? 'PUT' : 'POST', c.id ? '/api/contests/' + c.id : '/api/contests', body).then(function () { m.close(); App.toast('Concurso guardado', 'ok'); done(); }).catch(function (e) { App.toast(e.message, 'err'); });
    } }, 'Guardar')];
    if (c.id) actions.push(h('button', { class: 'btn danger', onclick: function () { if (confirm('¿Eliminar el concurso «' + c.name + '»?')) api('DELETE', '/api/contests/' + c.id).then(function () { m.close(); done(); }); } }, 'Eliminar'));
    var m = App.modal(c.id ? 'Editar concurso' : 'Nuevo concurso', h('div', { class: 'form' }, field('Nombre', f.name), field('Descripción', f.description), field('¿Qué se mide?', f.metric), ff,
      h('div', { class: 'two' }, field('Desde', f.start), field('Hasta', f.end)), field('Meta del concurso', f.target, 'Monto, cantidad de clientes o % (ej. 100 = 100% de la meta)'), field('Premio', f.prize),
      h('label', { class: 'check' }, f.see, h('span', null, 'Los vendedores pueden ver el ranking de los 10 primeros (si no, solo ven su posición)')), h('label', { class: 'check' }, f.active, h('span', null, 'Visible para vendedores y supervisores'))), actions);
    function parseMoney2(s) { var n = parseFloat(String(s).replace(/\./g, '').replace(',', '.')); return isFinite(n) ? n : null; }
  };

  App.views = App.views || {};
  Object.assign(App.views, { master: masterView, upload: function (r) { window.__drawCov = null; uploadView(r); }, uploadHist: function (r) { uploadView(r, true); }, metas: metasView, calendar: calendarView, team: teamView, cargas: cargasView, audit: auditView, system: systemView, account: accountView, company: companyView });
})(window.App);
