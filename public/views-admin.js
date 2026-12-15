/* Pantallas de gestión: carga de ventas, metas, calendario, equipo, publicaciones, auditoría, sistema, cuenta. */
'use strict';
(function (App) {
  var h = App.h, fmt = App.fmt, api = App.api, ui = App.ui;
  var field = function (label, input, hint) { return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null); };
  var parseMoney = function (s) { var n = parseFloat(String(s).replace(/[^\d,-]/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n) : 0; };
  var toDate = function (s) { return s; };

  // ---------- Cargar ventas ----------
  function uploadView(root) {
    App.clear(root);
    root.appendChild(ui.pageHead('Administración', 'Cargar ventas', 'Sube el Excel del ERP. El archivo se analiza en tu navegador; solo se envían los totales por día, vendedor y cliente.'));
    var zone = h('div', { class: 'card dropzone', tabindex: 0 });
    var input = h('input', { type: 'file', accept: '.xlsx,.xls,.xlsm,.csv', class: 'visually-hidden', id: 'file-in' });
    var out = h('div', { id: 'upload-out' });
    zone.appendChild(h('div', null, h('h3', null, 'Arrastra aquí el Excel de venta diaria'), h('p', { class: 'muted' }, 'o'), h('label', { class: 'btn primary', for: 'file-in' }, 'Elegir archivo'), input,
      h('p', { class: 'cell-sub' }, 'Columnas requeridas: TIDO, NUDO, ENDO, FEEMDO, KOFULIDO, NOKOFU, VALORNETO (más NOKOEN, NOKOFM, NOKOMR, NOKORU, NOZONA).')));
    root.appendChild(zone); root.appendChild(out);
    zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
    zone.addEventListener('drop', function (e) { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]); });
    input.addEventListener('change', function () { if (input.files[0]) handle(input.files[0]); });

    function handle(file) {
      App.clear(out);
      var status = h('div', { class: 'card loading' }, h('span', { class: 'spin' }), h('span', { id: 'parse-msg' }, 'Preparando…'));
      out.appendChild(status);
      file.arrayBuffer().then(function (buf) {
        var w = new Worker('parse-worker.js');
        w.onmessage = function (ev) {
          var m = ev.data;
          if (m.type === 'progress') { var el = document.getElementById('parse-msg'); if (el) el.textContent = m.text; }
          else if (m.type === 'done') { w.terminate(); preview(file, m.result); }
          else if (m.type === 'error') { w.terminate(); App.clear(out).appendChild(h('div', { class: 'card empty bad' }, h('h3', null, 'No se pudo leer el archivo'), h('p', null, m.message))); }
        };
        w.onerror = function (e) { App.clear(out).appendChild(h('div', { class: 'card empty bad' }, h('h3', null, 'Error al procesar el archivo'), h('p', null, e.message || 'Revisa que sea un Excel válido.'))); };
        w.postMessage({ buffer: buf }, [buf]);
      });
    }

    function preview(file, r) {
      App.clear(out);
      var s = r.summary, partial = h('input', { type: 'checkbox', checked: !!s.last_partial, id: 'partial' });
      var last = r.dates[r.dates.length - 1];
      out.appendChild(h('section', { class: 'kpis three' },
        h('div', { class: 'card kpi' }, h('p', { class: 'kpi-label' }, 'Venta neta del archivo'), h('p', { class: 'kpi-value' }, fmt.money(s.net_total)), h('p', { class: 'kpi-foot' }, 'Incluye ' + fmt.money(s.ncv_total) + ' en notas de crédito')),
        h('div', { class: 'card kpi' }, h('p', { class: 'kpi-label' }, 'Líneas y días'), h('p', { class: 'kpi-value' }, fmt.num(s.used) + ' líneas'), h('p', { class: 'kpi-foot' }, r.dates.length + ' días · ' + fmt.date(r.dates[0].date) + ' a ' + fmt.date(last.date))),
        h('div', { class: 'card kpi' }, h('p', { class: 'kpi-label' }, 'Vendedores y clientes'), h('p', { class: 'kpi-value' }, r.vendors.length + ' / ' + fmt.num(r.clients.length)), h('p', { class: 'kpi-foot' }, 'Documentos: ' + Object.keys(s.doc_types).map(function (k) { return k + ' ' + fmt.num(s.doc_types[k]); }).join(' · ')))));
      if (r.warnings.length) out.appendChild(h('div', { class: 'card warn-box' }, h('h3', null, 'Revisa antes de publicar'), h('ul', null, r.warnings.map(function (w) { return h('li', null, w); }))));
      out.appendChild(h('div', { class: 'card' }, h('h3', null, 'Detalle por día'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
          h('thead', null, h('tr', null, h('th', null, 'Fecha'), h('th', { class: 'num' }, 'Líneas'), h('th', { class: 'num' }, 'Venta neta'))),
          h('tbody', null, r.dates.map(function (d) { return h('tr', null, h('td', null, fmt.wd(d.date) + ' ' + fmt.date(d.date) + (s.low_days.indexOf(d.date) >= 0 ? '  ⚠' : '')), h('td', { class: 'num' }, fmt.num(d.lines)), h('td', { class: 'num' }, fmt.money(d.net))); })))),
        h('p', { class: 'hint' }, 'Al publicar, los días de este archivo reemplazan los que ya estaban cargados; los demás días no se tocan, por lo que puedes volver a subir el mismo archivo sin duplicar ventas.')));
      var bar = h('div', { class: 'meter big hidden' }, h('div', { class: 'meter-fill', style: 'width:0%' }));
      var msg = h('p', { class: 'cell-sub' });
      var pub = h('button', { class: 'btn primary', onclick: function () { publish(); } }, 'Publicar ventas');
      var cancel = h('button', { class: 'btn', onclick: function () { App.clear(out); input.value = ''; } }, 'Cancelar');
      out.appendChild(h('div', { class: 'card' },
        h('label', { class: 'check' }, partial, h('span', null, 'El último día (' + fmt.date(last.date) + ') está incompleto y se sigue vendiendo. No lo uses para calcular el ritmo ni la proyección.')),
        h('div', { class: 'actions' }, pub, cancel), bar, msg));

      function chunked(id, key, rows, size, step) {
        var i = 0;
        function next() {
          if (i >= rows.length) return Promise.resolve();
          var body = {}; body[key] = rows.slice(i, i + size); i += size;
          return api('POST', '/api/cargas/' + id + '/chunk', body).then(function () { step(Math.min(i, rows.length)); return next(); });
        }
        return next();
      }
      function publish() {
        pub.disabled = cancel.disabled = true; bar.classList.remove('hidden');
        var total = r.cd.length + r.fd.length + r.clients.length, done = 0, fill = bar.firstChild, cid;
        var step = function (n) { fill.style.width = Math.min(100, (done + n) / total * 100) + '%'; };
        msg.textContent = 'Enviando datos…';
        api('POST', '/api/cargas', { filename: file.name, dates: r.dates.map(function (d) { return d.date; }), rows_src: s.rows, net_total: s.net_total, last_partial: partial.checked })
          .then(function (c) {
            cid = c.id;
            return chunked(cid, 'cd', r.cd, 1500, step).then(function () { done += r.cd.length; return chunked(cid, 'fd', r.fd, 1500, step); })
              .then(function () { done += r.fd.length; return chunked(cid, 'clients', r.clients, 1500, step); })
              .then(function () { return api('POST', '/api/cargas/' + cid + '/chunk', { vendors: r.vendors }); });
          })
          .then(function () { msg.textContent = 'Publicando…'; return api('POST', '/api/cargas/' + cid + '/publish'); })
          .then(function () {
            App.state.period = last.date.slice(0, 7);
            App.clear(out).appendChild(h('div', { class: 'card empty good' }, h('h3', null, '✔ Ventas publicadas'), h('p', null, fmt.num(s.used) + ' líneas · ' + fmt.money(s.net_total) + ' netos · ' + r.dates.length + ' días.'),
              h('div', { class: 'actions center' }, h('a', { class: 'btn primary', href: '#/resumen' }, 'Ver resumen'), h('a', { class: 'btn', href: '#/equipo' }, 'Revisar equipo y vendedores nuevos'))));
            App.toast('Ventas publicadas', 'ok');
          })
          .catch(function (e) {
            if (cid) api('DELETE', '/api/cargas/' + cid).catch(function () { });
            pub.disabled = cancel.disabled = false; bar.classList.add('hidden'); msg.textContent = '';
            App.toast(e.message, 'err');
          });
      }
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

  function teamView(root) {
    ui.loading(root);
    var tab = 'vendedores';
    return api('GET', '/api/team').then(function (t) {
      var edit = App.state.me.can.team_edit;
      var sups = t.users.filter(function (u) { return u.role === 'supervisor' && u.active; });
      function draw() {
        App.clear(root);
        root.appendChild(ui.pageHead('Administración', 'Equipo comercial', edit ? 'Asigna supervisores, crea usuarios y reinicia claves.' : 'Vista de solo lectura.',
          edit ? h('button', { class: 'btn primary', onclick: newUser }, '+ Nuevo usuario') : null));
        root.appendChild(h('div', { class: 'tabs' }, ['vendedores', 'usuarios'].map(function (k) { return h('button', { class: 'tab' + (tab === k ? ' on' : ''), onclick: function () { tab = k; draw(); } }, k === 'vendedores' ? 'Vendedores y canales' : 'Usuarios y accesos'); })));
        root.appendChild(tab === 'vendedores' ? vendorsTab() : usersTab());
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
          return h('tr', null, h('td', { class: 'mono' }, v.code), h('td', null, v.name), h('td', null, kind), h('td', null, sup), h('td', null, act),
            h('td', null, v.username ? h('span', { class: 'mono' }, v.username) : (edit && v.kind === 'vendedor' ? h('button', { class: 'btn small', onclick: function () {
              api('POST', '/api/users', { username: 'v' + v.code.toLowerCase(), name: v.name, role: 'vendedor', vendor_code: v.code }).then(function (u) { credentialsModal('Usuario creado', [u]); reload(); }).catch(function (e) { App.toast(e.message, 'err'); });
            } }, 'Crear acceso') : h('span', { class: 'muted' }, '—'))));
        });
        return h('div', { class: 'card' },
          edit && pending ? h('div', { class: 'actions between' }, h('p', { class: 'hint warn' }, pending + ' vendedores no tienen acceso todavía.'), h('button', { class: 'btn', onclick: function (e) {
            App.busy(e.target, api('POST', '/api/users/bulk-vendors')).then(function (r) { credentialsModal('Accesos creados para vendedores', r.created); reload(); }).catch(function (er) { App.toast(er.message, 'err'); });
          } }, 'Crear accesos para todos')) : null,
          h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('thead', null, h('tr', null, ['Código', 'Nombre (ERP)', 'Tipo', 'Supervisor', 'Activo', 'Acceso'].map(function (x) { return h('th', null, x); }))), h('tbody', null, rows))),
          h('p', { class: 'hint' }, 'Tipo «Canal» es para ventas que no son de un vendedor de terreno (ecommerce, oficina, etc.): suman al total de la empresa pero no entran a rankings ni concursos.'));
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
      function newUser() {
        var name = h('input', { type: 'text' }), user = h('input', { type: 'text', placeholder: 'ej: jperez' }), role = h('select', null, roleOptions('supervisor'));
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
  Object.assign(App.views, { upload: uploadView, metas: metasView, calendar: calendarView, team: teamView, cargas: cargasView, audit: auditView, system: systemView, account: accountView });
})(window.App);
