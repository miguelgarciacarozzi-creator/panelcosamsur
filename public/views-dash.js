/* Pantallas de lectura: resumen (empresa / equipo / vendedor), vendedores y concursos. */
'use strict';
(function (App) {
  var h = App.h, fmt = App.fmt, api = App.api;

  var METRIC_LABEL = { net: 'Venta neta del período', avance: '% de avance de la meta', clients: 'Clientes con compra', family: 'Venta de la familia', brand: 'Venta de la marca' };
  function metricValue(metric, v) {
    if (metric === 'avance') return fmt.pct(v, 1);
    if (metric === 'clients') return fmt.num(v) + ' clientes';
    return fmt.money(v);
  }

  function loading(root, text) { App.clear(root).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spin' }), text || 'Cargando…')); }
  function fail(root, e) { App.clear(root).appendChild(h('div', { class: 'card empty' }, h('h3', null, 'No se pudo cargar'), h('p', null, e.message))); }

  function pageHead(eyebrow, title, sub, right) {
    return h('header', { class: 'page-head' },
      h('div', null, h('p', { class: 'eyebrow' }, eyebrow), h('h1', null, title), sub ? h('p', { class: 'sub' }, sub) : null),
      right ? h('div', { class: 'head-right' }, right) : null);
  }
  function stat(label, value, foot, cls, extra) {
    return h('div', { class: 'card kpi ' + (cls || '') }, h('p', { class: 'kpi-label' }, label), h('p', { class: 'kpi-value' }, value), extra || null, foot ? h('p', { class: 'kpi-foot' }, foot) : null);
  }
  function chip(text, tone) { return h('span', { class: 'chip ' + (tone || '') }, text); }

  // ---------- Resumen ----------
  function headline(d, self) {
    var k = d.kpis, c = d.calendar;
    if (!(k.meta > 0)) return { tone: 'muted', text: self ? 'Todavía no tienes una meta cargada para este mes. Tu jefatura la ingresará pronto.' : 'Aún no hay metas cargadas para este período: el avance y la proyección contra meta aparecerán al cargarlas.' };
    var who = self ? 'tu' : 'la';
    var t = App.tone(k.projPct);
    var verb = k.projPct >= 1 ? 'Vas en camino a superar ' + who + ' meta' : k.projPct >= 0.9 ? 'Estás cerca de ' + who + ' meta pero necesitas acelerar' : 'Vas bajo el ritmo que exige ' + who + ' meta';
    return { tone: t, text: verb + ': al ritmo actual cerrarías en ' + fmt.short(k.proj) + ' (' + fmt.pct(k.projPct) + (self ? ' de tu meta' : ' de la meta') + ').' };
  }

  function dashboardView(root, params) {
    loading(root);
    var q = '/api/dashboard?' + (App.state.period ? 'period=' + App.state.period : '') + (params.vendor ? '&vendor=' + encodeURIComponent(params.vendor) : '');
    return api('GET', q).then(function (d) {
      App.state.periods = d.periods; App.state.period = d.period; App.updatePeriodSelect();
      App.clear(root);
      var me = App.state.me.user, self = me.role === 'vendedor';
      var sc = d.scope;
      var eyebrow = self ? 'Mi panel de ventas' : me.role === 'supervisor' ? 'Panel de supervisor' : 'Centro de control';
      var title = params.vendor ? sc.label : self ? 'Hola, ' + me.name.split(' ')[0].charAt(0) + me.name.split(' ')[0].slice(1).toLowerCase() : me.role === 'supervisor' ? 'Mi equipo' : 'Resumen';
      var back = params.vendor && !self ? [h('a', { class: 'btn ghost', href: '#/vendedores' }, '← Volver a vendedores'),
        h('a', { class: 'btn', href: '#/historial/' + encodeURIComponent(params.vendor) }, 'Ver historial'), h('a', { class: 'btn', href: '#/oportunidades/' + encodeURIComponent(params.vendor) }, 'Ver oportunidades')] : null;
      var sub = 'Período activo: ' + fmt.period(d.period) + (d.calendar.lastDate ? ' · Datos hasta ' + fmt.date(d.calendar.lastDate) : ' · Sin ventas cargadas');
      root.appendChild(pageHead(eyebrow, title, sub, [back, d.calendar.partialDay ? chip('Día en curso: ' + fmt.date(d.calendar.lastDate) + ' (parcial)', 'warn') : null]));

      if (d.empty || !d.kpis) {
        root.appendChild(h('div', { class: 'card empty' }, h('h3', null, 'Sin datos para mostrar'), h('p', null, self ? 'Tu usuario aún no tiene ventas asociadas. Pide a administración que revise tu código de vendedor.' : 'No hay vendedores asignados a tu equipo todavía.')));
        return;
      }
      if (!d.calendar.lastDate) {
        root.appendChild(h('div', { class: 'card empty' }, h('h3', null, 'Aún no hay ventas en este período'),
          App.state.me.can.upload ? h('p', null, 'Carga el Excel de venta diaria desde ', h('a', { href: '#/cargar' }, 'Cargar ventas'), '.') : h('p', null, 'Administración publicará la venta diaria pronto.')));
        return;
      }

      var hl = headline(d, self);
      root.appendChild(h('div', { class: 'banner ' + hl.tone }, hl.text));

      var k = d.kpis, c = d.calendar;
      var idealPct = c.totalW > 0 ? c.closedW / c.totalW : 0;
      root.appendChild(h('section', { class: 'kpis' },
        stat(self || params.vendor ? 'Venta acumulada' : 'Venta acumulada', fmt.money(k.net), 'Neta (sin IVA, con devoluciones) hasta el ' + fmt.date(c.lastDate)),
        stat('Meta del mes', k.meta > 0 ? fmt.money(k.meta) : 'Sin meta', k.meta > 0 ? 'Meta mensual neta' : 'Se carga en Metas'),
        stat('Avance de la meta', k.avance == null ? '—' : fmt.pct(k.avance, 1), k.meta > 0 ? 'Debería ir en ' + fmt.pct(idealPct) + ' a esta fecha' : null, '', k.meta > 0 ? App.progress(k.avance, App.tone(k.pace)) : null),
        stat('Proyección de cierre', fmt.money(k.proj), k.projPct == null ? 'Promedio diario × días hábiles del mes' : fmt.pct(k.projPct, 1) + ' de la meta', 'tone-' + App.tone(k.projPct)),
        stat(k.meta > 0 && k.net >= k.meta ? 'Meta cumplida' : 'Falta por vender', k.meta > 0 ? (k.net >= k.meta ? '+' + fmt.money(k.net - k.meta) : fmt.money(k.falta)) : '—',
          k.meta > 0 && k.net < k.meta ? 'Necesitas ' + fmt.money(k.needPerDay) + ' por día hábil (' + fmt.days(c.remW) + ' restantes)' : (k.meta > 0 ? 'Sobre la meta del mes' : null)),
        stat('Promedio diario', fmt.money(k.avgDaily), fmt.days(c.closedW) + ' de ' + fmt.days(c.totalW) + ' días hábiles transcurridos')));

      root.appendChild(h('section', { class: 'strip' },
        h('div', null, h('b', null, fmt.num(k.clients)), ' clientes con compra'),
        h('div', null, h('b', null, fmt.num(k.docs)), ' documentos de venta'),
        h('div', null, h('b', null, fmt.money(k.ticket)), ' ticket promedio'),
        d.compare ? h('div', null, 'vs ' + fmt.period(d.compare.prevPeriod).split(' ')[0].toLowerCase() + ' a igual fecha: ', h('b', { class: k.net >= d.compare.prevSame ? 'up-up' : 'up-down' }, (k.net >= d.compare.prevSame ? '▲ ' : '▼ ') + fmt.pct(Math.abs(k.net / (d.compare.prevSame || 1) - 1), 1)), ' (' + fmt.short(d.compare.prevSame) + ')') : null,
        h('div', null, h('b', null, fmt.money(k.ncv)), ' en notas de crédito')));

      root.appendChild(h('section', { class: 'grid-2' },
        h('div', { class: 'card' }, h('h3', null, 'Avance frente a la ruta de la meta'),
          h('p', { class: 'legend' }, h('i', { class: 'sw s-actual' }), 'Acumulado real', h('i', { class: 'sw s-ideal' }), 'Ruta de la meta', h('i', { class: 'sw s-proj' }), 'Proyección'),
          App.progressChart(d)),
        h('div', { class: 'card' }, h('h3', null, 'Venta neta por día'),
          h('p', { class: 'legend' }, h('i', { class: 'sw s-bar' }), 'Día cerrado', h('i', { class: 'sw s-partial' }), 'Día en curso', h('i', { class: 'sw s-avg' }), 'Promedio'),
          App.dailyChart(d))));

      if (self || params.vendor) { var obox = h('div'); root.appendChild(obox); App.opportunitiesTeaser(obox, params.vendor || null); }
      if (self) { var cbox = h('div', { id: 'my-contests' }); root.appendChild(cbox); contestsInline(cbox); }

      if (d.supervisors && d.supervisors.length) root.appendChild(supervisorsTable(d));
      if (d.vendors) root.appendChild(vendorsTable(d, true));

      var tot = d.families.reduce(function (a, r) { return a + r.net; }, 0);
      root.appendChild(h('section', { class: 'grid-3' },
        h('div', { class: 'card' }, h('h3', null, 'Venta por familia'), d.families.length ? App.hbars(d.families.slice(0, 8), 'family', 'net', k.net) : h('p', { class: 'muted' }, 'Sin datos')),
        h('div', { class: 'card' }, h('h3', null, 'Venta por marca'), d.brands.length ? App.hbars(d.brands.slice(0, 8), 'brand', 'net', k.net) : h('p', { class: 'muted' }, 'Sin datos')),
        h('div', { class: 'card' }, h('h3', null, self || params.vendor ? 'Mis mejores clientes' : 'Mejores clientes'), clientsTable(d.topClients))));

      root.appendChild(h('p', { class: 'foot-note' }, d.lastCarga ? 'Última publicación: ' + fmt.dt(d.lastCarga.uploaded_at) + ' · ' + (d.lastCarga.filename || '') : '',
        ' · La proyección usa el promedio por día hábil de los días cerrados × los días hábiles del mes (calendario editable).'));
    }).catch(function (e) { fail(root, e); });
  }

  function clientsTable(rows) {
    if (!rows.length) return h('p', { class: 'muted' }, 'Sin datos');
    return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
      h('thead', null, h('tr', null, h('th', null, 'Cliente'), h('th', { class: 'num' }, 'Venta'))),
      h('tbody', null, rows.map(function (r) {
        return h('tr', null, h('td', null, h('div', { class: 'cell-main' }, r.name || r.id), h('div', { class: 'cell-sub' }, [r.rubro, r.zona && r.zona !== 'NaN' ? 'ruta ' + r.zona.toLowerCase() : ''].filter(Boolean).join(' · '))), h('td', { class: 'num' }, fmt.money(r.net)));
      }))));
  }

  function supervisorsTable(d) {
    return h('section', { class: 'card' }, h('h3', null, 'Supervisores'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['Supervisor', 'Vendedores', 'Venta', 'Meta', 'Avance', 'Proyección', '% proyectado'].map(function (t, i) { return h('th', { class: i ? 'num' : '' }, t); }))),
        h('tbody', null, d.supervisors.map(function (s) {
          return h('tr', null, h('td', null, s.name), h('td', { class: 'num' }, s.vendors), h('td', { class: 'num' }, fmt.money(s.net)), h('td', { class: 'num' }, s.meta ? fmt.money(s.meta) : '—'),
            h('td', { class: 'num' }, fmt.pct(s.avance, 1)), h('td', { class: 'num' }, fmt.money(s.proj)), h('td', { class: 'num' }, chip(fmt.pct(s.projPct), App.tone(s.projPct))));
        })))),
      d.noSupervisor ? h('p', { class: 'hint warn' }, d.noSupervisor + ' vendedores no tienen supervisor asignado (se asigna en Equipo).') : null);
  }

  function vendorsTable(d, compactTitle) {
    var self = App.state.me.user.role;
    var field = d.vendors.filter(function (v) { return v.kind === 'vendedor'; }), other = d.vendors.filter(function (v) { return v.kind !== 'vendedor' && (v.net !== 0 || v.meta > 0); });
    function row(v) {
      return h('tr', { class: 'click', tabindex: 0, onclick: function () { location.hash = '#/vendedor/' + encodeURIComponent(v.code); }, onkeydown: function (e) { if (e.key === 'Enter') location.hash = '#/vendedor/' + encodeURIComponent(v.code); } },
        h('td', null, h('div', { class: 'cell-main' }, v.name), h('div', { class: 'cell-sub' }, v.code + (v.supervisor ? ' · ' + v.supervisor : ''))),
        h('td', { class: 'num' }, fmt.money(v.net)), h('td', { class: 'num' }, v.meta ? fmt.money(v.meta) : '—'),
        h('td', { class: 'num meterc' }, v.avance == null ? '—' : h('div', { class: 'inline-meter' }, App.progress(v.avance, App.tone(v.pace)), h('span', null, fmt.pct(v.avance)))),
        h('td', { class: 'num' }, fmt.money(v.proj)), h('td', { class: 'num' }, v.projPct == null ? '—' : chip(fmt.pct(v.projPct), App.tone(v.projPct))),
        h('td', { class: 'num' }, fmt.num(v.clients)), h('td', { class: 'num muted' }, v.web ? fmt.money(v.web) : '—'), h('td', { class: 'num' }, v.ncv ? fmt.money(v.ncv) : '—'));
    }
    function sum(list, label) {
      var net = 0, cn = 0, meta = 0, cl = 0, ncv = 0, web = 0;
      list.forEach(function (v) { net += v.net; cn += v.closedNet; meta += v.meta; cl += v.clients; ncv += v.ncv; web += v.web || 0; });
      var c = d.calendar, proj = c.closedW > 0 ? cn + cn / c.closedW * (c.totalW - c.closedW) : net;
      return h('tr', { class: 'total' }, h('td', null, label), h('td', { class: 'num' }, fmt.money(net)), h('td', { class: 'num' }, meta ? fmt.money(meta) : '—'), h('td', { class: 'num' }, meta ? fmt.pct(net / meta) : '—'),
        h('td', { class: 'num' }, fmt.money(proj)), h('td', { class: 'num' }, meta ? chip(fmt.pct(proj / meta), App.tone(proj / meta)) : '—'), h('td', { class: 'num' }, fmt.num(cl)), h('td', { class: 'num' }, web ? fmt.money(web) : '—'), h('td', { class: 'num' }, ncv ? fmt.money(ncv) : '—'));
    }
    var head = ['Vendedor', 'Venta', 'Meta', 'Avance', 'Proyección', '% proyectado', 'Clientes', 'De ella, web', 'Dev. (NC)'];
    var withMeta = field.filter(function (v) { return v.meta > 0; });
    return h('section', { class: 'card' }, h('h3', null, self === 'supervisor' ? 'Mis vendedores' : 'Vendedores'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, head.map(function (t, i) { return h('th', { class: i ? 'num' : '' }, t); }))),
        h('tbody', null, field.map(row), field.length ? sum(field, 'Total vendedores') : null,
          other.length ? h('tr', { class: 'sep' }, h('td', { colspan: 9 }, 'Canales sin cliente en la maestra (no asignables a un vendedor)')) : null, other.map(row)))),
      withMeta.length < field.length && self !== 'supervisor' ? h('p', { class: 'hint warn' }, (field.length - withMeta.length) + ' vendedores no tienen meta en este período.') : null);
  }

  function vendorsView(root) {
    // La misma tabla, como pantalla propia
    loading(root);
    var q = '/api/dashboard?' + (App.state.period ? 'period=' + App.state.period : '');
    return api('GET', q).then(function (d) {
      App.state.periods = d.periods; App.state.period = d.period; App.updatePeriodSelect();
      App.clear(root);
      root.appendChild(pageHead('Equipo comercial', 'Vendedores', 'Período: ' + fmt.period(d.period) + ' · toca un vendedor para ver su detalle'));
      if (!d.vendors) { root.appendChild(h('div', { class: 'card empty' }, h('p', null, 'No hay vendedores para mostrar.'))); return; }
      if (d.supervisors && d.supervisors.length) root.appendChild(supervisorsTable(d));
      root.appendChild(vendorsTable(d));
    }).catch(function (e) { fail(root, e); });
  }

  // ---------- Concursos ----------
  function contestCard(c, role, onEdit) {
    var money = c.metric !== 'avance' && c.metric !== 'clients';
    var statusTone = c.status === 'activo' ? 'good' : c.status === 'próximo' ? 'warn' : 'muted';
    var kids = [h('div', { class: 'contest-head' },
      h('div', null, h('h3', null, c.name), h('p', { class: 'cell-sub' }, METRIC_LABEL[c.metric] + (c.filter ? ': ' + c.filter : '') + ' · ' + fmt.date(c.start_date) + ' al ' + fmt.date(c.end_date))),
      h('div', { class: 'head-right' }, chip(c.status, statusTone), c.active ? null : chip('oculto', 'muted'), onEdit ? h('button', { class: 'btn small', onclick: function () { onEdit(c); } }, 'Editar') : null))];
    if (c.description) kids.push(h('p', { class: 'contest-desc' }, c.description));
    if (c.prize) kids.push(h('p', { class: 'prize' }, h('b', null, 'Premio: '), c.prize));
    if (c.target) kids.push(h('p', { class: 'cell-sub' }, 'Meta del concurso: ' + metricValue(c.metric, c.target)));

    if (role === 'vendedor') {
      if (c.me) {
        var m = c.me;
        kids.push(h('div', { class: 'me-box' },
          h('div', null, h('p', { class: 'kpi-label' }, 'Tu posición'), h('p', { class: 'pos' }, '#' + m.pos, h('span', null, ' de ' + c.participants))),
          h('div', null, h('p', { class: 'kpi-label' }, 'Tu resultado'), h('p', { class: 'kpi-value' }, metricValue(c.metric, m.value)))));
        if (c.target) kids.push(h('div', { class: 'target-row' }, App.progress(m.value / c.target, m.value >= c.target ? 'good' : ''), h('span', null, fmt.pct(m.value / c.target) + ' de la meta del concurso' + (m.value < c.target ? ' · te faltan ' + metricValue(c.metric, c.target - m.value) : ' · ¡meta lograda!'))));
        if (m.gap_to_next) kids.push(h('p', { class: 'hint' }, 'Para subir una posición te faltan ' + metricValue(c.metric, m.gap_to_next) + '.'));
        else if (m.pos === 1) kids.push(h('p', { class: 'hint good' }, 'Vas en el primer lugar.'));
      } else kids.push(h('p', { class: 'muted' }, 'Aún no apareces en este concurso.'));
      if (c.rows) kids.push(h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Vendedor'), h('th', { class: 'num' }, 'Resultado'))),
        h('tbody', null, c.rows.map(function (r) { return h('tr', { class: r.me ? 'me' : '' }, h('td', null, r.pos), h('td', null, r.name + (r.me ? ' (tú)' : '')), h('td', { class: 'num' }, metricValue(c.metric, r.value))); })))));
    } else if (c.rows) {
      var rows = c.rows.slice(0, role === 'supervisor' ? 50 : 15);
      kids.push(h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
        h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Vendedor'), h('th', { class: 'num' }, 'Resultado'), c.target ? h('th', { class: 'num' }, 'vs meta') : null)),
        h('tbody', null, rows.map(function (r) {
          return h('tr', null, h('td', null, r.pos), h('td', null, r.name), h('td', { class: 'num' }, metricValue(c.metric, r.value)), c.target ? h('td', { class: 'num' }, chip(fmt.pct(r.value / c.target), r.value >= c.target ? 'good' : 'muted')) : null);
        })))));
      if (role !== 'supervisor' && c.rows.length > 15) kids.push(h('p', { class: 'cell-sub' }, 'Mostrando los 15 primeros de ' + c.rows.length + '.'));
      if (role === 'supervisor') kids.push(h('p', { class: 'cell-sub' }, 'Se muestran solo tus vendedores; la posición es sobre ' + c.participants + ' participantes.'));
    }
    return h('article', { class: 'card contest' }, kids);
  }

  function contestsInline(box) {
    api('GET', '/api/contests').then(function (r) {
      var list = r.contests.filter(function (c) { return c.status !== 'finalizado'; });
      if (!list.length) return;
      box.appendChild(h('h2', { class: 'section-title' }, 'Mis concursos'));
      box.appendChild(h('div', { class: 'grid-contests' }, list.map(function (c) { return contestCard(c, 'vendedor'); })));
    }).catch(function () { });
  }

  function contestsView(root) {
    loading(root);
    return api('GET', '/api/contests').then(function (r) {
      App.clear(root);
      var me = App.state.me, role = me.user.role, can = me.can.contests_edit;
      root.appendChild(pageHead(role === 'vendedor' ? 'Mi panel' : 'Incentivos', 'Concursos', null,
        can ? h('button', { class: 'btn primary', onclick: function () { App.contestForm(null, function () { contestsView(root); }); } }, '+ Nuevo concurso') : null));
      if (!r.contests.length) { root.appendChild(h('div', { class: 'card empty' }, h('h3', null, 'No hay concursos'), h('p', null, can ? 'Crea el primero con el botón de arriba.' : 'Cuando haya un concurso vigente aparecerá aquí.'))); return; }
      root.appendChild(h('div', { class: 'grid-contests' }, r.contests.map(function (c) { return contestCard(c, role, can ? function (cc) { App.contestForm(cc, function () { contestsView(root); }); } : null); })));
    }).catch(function (e) { fail(root, e); });
  }

  App.views = App.views || {};
  App.views.dashboard = dashboardView; App.views.vendors = vendorsView; App.views.contests = contestsView;
  App.ui = { pageHead: pageHead, chip: chip, loading: loading, fail: fail };
})(window.App);
