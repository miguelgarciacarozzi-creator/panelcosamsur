/* Historial de ventas y oportunidades de venta. */
'use strict';
(function (App) {
  var h = App.h, fmt = App.fmt, api = App.api, ui = App.ui;

  function vendorSelect(route, current, vendors, allLabel) {
    if (!vendors || !vendors.length) return null;
    return h('label', { class: 'inline-select' }, h('span', null, 'Ver:'),
      h('select', { 'aria-label': 'Vendedor', onchange: function (e) { location.hash = '#/' + route + (e.target.value ? '/' + encodeURIComponent(e.target.value) : ''); } },
        h('option', { value: '' }, allLabel), vendors.map(function (v) { return h('option', { value: v.code, selected: v.code === current }, v.name); })));
  }
  function varText(cur, prev) {
    if (!prev) return '—';
    var d = cur / prev - 1;
    return h('span', { class: d >= 0 ? 'up-up' : 'up-down' }, (d >= 0 ? '▲ ' : '▼ ') + fmt.pct(Math.abs(d), 1));
  }
  function stat(label, value, foot) { return h('div', { class: 'card kpi' }, h('p', { class: 'kpi-label' }, label), h('p', { class: 'kpi-value' }, value), foot ? h('p', { class: 'kpi-foot' }, foot) : null); }

  // ---------- Comparativo año contra año ----------
  var MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  function growth(a, b) {
    if (!a || b == null) return h('span', { class: 'cell-sub' }, '—');
    var d = b / a - 1;
    return h('span', { class: d >= 0 ? 'up-up' : 'up-down' }, (d >= 0 ? '▲ ' : '▼ ') + fmt.pct(Math.abs(d), 1));
  }
  function yoyCard(box, params, year) {
    var q = [];
    if (params.vendor) q.push('vendor=' + encodeURIComponent(params.vendor));
    if (year) q.push('year=' + year);
    api('GET', '/api/yoy' + (q.length ? '?' + q.join('&') : '')).then(function (d) {
      App.clear(box);
      if (!d.rows.length || !d.years.length) return;
      if (d.pending) setTimeout(function () { if (box.isConnected) yoyCard(box, params, d.year); }, 600);
      var nn = function (v) { return v == null ? '…' : fmt.num(v); };
      var sel = h('select', { class: 'inline-select', onchange: function () { yoyCard(box, params, this.value); } }, d.years.map(function (y) { return h('option', { value: y, selected: y === d.year }, y + ' vs ' + (y - 1)); }));
      var rows = [], tot = { an: 0, bn: 0, n: 0 };
      d.rows.forEach(function (r) {
        if (!r.a && !r.b) return;
        var both = r.a && r.b && !r.partial;
        if (both) { tot.an += r.a.net; tot.bn += r.b.net; tot.n++; }
        var vs = r.partial ? (r.same ? growth(r.same.prev, r.same.cur) : h('span', { class: 'cell-sub' }, '—')) : (r.a && r.b ? growth(r.a.net, r.b.net) : h('span', { class: 'cell-sub' }, '—'));
        var diff = r.partial ? (r.same ? r.same.cur - r.same.prev : null) : (r.a && r.b ? r.b.net - r.a.net : null);
        rows.push(h('tr', null,
          h('td', null, h('div', { class: 'cell-main' }, MES[r.m - 1]), r.partial ? h('div', { class: 'cell-sub' }, 'en curso · al ' + fmt.date(r.same ? r.same.date : d.lastDate)) : null),
          h('td', { class: 'num' }, r.a ? fmt.money(r.a.net) : '—'),
          h('td', { class: 'num' }, r.b ? fmt.money(r.b.net) : '—'),
          h('td', { class: 'num' }, diff == null ? '—' : (diff >= 0 ? '+' : '−') + fmt.money(Math.abs(diff))),
          h('td', { class: 'num' }, vs),
          h('td', { class: 'num' }, r.a ? nn(r.a.att) : '—'), h('td', { class: 'num' }, r.b ? nn(r.b.att) : '—'), h('td', { class: 'num' }, both && r.a.att != null && r.b.att != null ? growth(r.a.att, r.b.att) : '—'),
          h('td', { class: 'num' }, r.a ? nn(r.a.buy) : '—'), h('td', { class: 'num' }, r.b ? nn(r.b.buy) : '—'), h('td', { class: 'num' }, both && r.a.buy != null && r.b.buy != null ? growth(r.a.buy, r.b.buy) : '—')));
      });
      if (tot.n) rows.push(h('tr', { class: 'tot' },
        h('td', null, h('div', { class: 'cell-main' }, 'Total ' + tot.n + ' meses cerrados')),
        h('td', { class: 'num' }, fmt.money(tot.an)), h('td', { class: 'num' }, fmt.money(tot.bn)), h('td', { class: 'num' }, (tot.bn >= tot.an ? '+' : '−') + fmt.money(Math.abs(tot.bn - tot.an))), h('td', { class: 'num' }, growth(tot.an, tot.bn)),
        h('td', { colspan: 6 })));
      var head1 = h('tr', null, h('th', { rowspan: 2 }, 'Mes'), h('th', { class: 'num grp', colspan: 4 }, 'Venta neta'), h('th', { class: 'num grp', colspan: 3 }, 'Clientes atendidos'), h('th', { class: 'num grp', colspan: 3 }, 'Clientes con compra'));
      var sub = ['' + d.prev, '' + d.year, 'Diferencia', 'Crecim.', '' + d.prev, '' + d.year, 'Crecim.', '' + d.prev, '' + d.year, 'Crecim.'];
      var head2 = h('tr', null, sub.map(function (s) { return h('th', { class: 'num' }, s); }));
      box.appendChild(h('div', { class: 'card' }, h('div', { class: 'row-between' }, h('h3', null, 'Comparativo año contra año'), sel),
        h('p', { class: 'muted' }, 'Atendidos: clientes con alguna venta en el mes. Con compra: clientes cuya venta neta del mes es positiva (después de devoluciones).' + (d.pending ? ' Calculando clientes de ' + d.pending + ' meses más…' : '')),
        h('div', { class: 'table-wrap' }, h('table', { class: 'tbl yoy' }, h('thead', null, head1, head2), h('tbody', null, rows)))));
    }).catch(function () { App.clear(box); });
  }

  // ---------- Historial ----------
  function historyView(root, params) {
    ui.loading(root);
    var role = App.state.me.user.role, self = role === 'vendedor';
    return api('GET', '/api/history' + (params.vendor ? '?vendor=' + encodeURIComponent(params.vendor) : '')).then(function (d) {
      App.clear(root);
      var title = self ? 'Mi historia de ventas' : 'Historial de ventas';
      var sub = d.scope.type === 'vendor' ? d.scope.label : (role === 'supervisor' ? 'Mi equipo' : 'Toda la empresa');
      root.appendChild(ui.pageHead(self ? 'Mi panel' : 'Análisis', title, sub + ' · neto, sin IVA y con devoluciones', vendorSelect('historial', params.vendor, d.vendors, role === 'supervisor' ? 'Todo mi equipo' : 'Toda la empresa')));
      var ms = d.months;
      if (!ms.length) { root.appendChild(h('div', { class: 'card empty' }, h('h3', null, 'Sin historial todavía'), h('p', null, 'Cuando se carguen las ventas de meses anteriores aparecerán aquí.'))); return; }
      var closed = ms.filter(function (m) { return !m.current; });
      var best = ms.reduce(function (a, m) { return !m.current && (!a || m.net > a.net) ? m : a; }, null);
      var avg = closed.length ? closed.reduce(function (a, m) { return a + m.net; }, 0) / closed.length : 0;
      var withMeta = closed.filter(function (m) { return m.meta > 0; }), hit = withMeta.filter(function (m) { return m.net >= m.meta; }).length;
      var cur = ms[ms.length - 1], prev = ms.length > 1 ? ms[ms.length - 2] : null;
      root.appendChild(h('section', { class: 'kpis' },
        stat('Mejor mes', best ? fmt.money(best.net) : '—', best ? fmt.period(best.period) : 'Aún sin meses cerrados'),
        stat('Promedio mensual', closed.length ? fmt.money(avg) : '—', closed.length ? 'Últimos ' + closed.length + ' meses cerrados' : null),
        stat('Metas cumplidas', withMeta.length ? hit + ' de ' + withMeta.length : '—', withMeta.length ? 'Meses cerrados con meta cargada' : 'No hay metas cargadas en meses anteriores')));
      root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Venta neta por mes'),
        h('p', { class: 'legend' }, h('i', { class: 'sw s-bar' }), 'Mes cerrado', h('i', { class: 'sw s-partial' }), 'Mes en curso', h('i', { class: 'sw s-meta' }), 'Meta'), App.monthlyChart(ms)));
      var ybox = h('div'); root.appendChild(ybox); yoyCard(ybox, params, null);
      var rows = ms.slice().reverse().map(function (m, i, arr) {
        var before = arr[i + 1];
        return h('tr', null, h('td', null, h('div', { class: 'cell-main' }, fmt.period(m.period)), m.current ? h('div', { class: 'cell-sub' }, 'en curso · datos al ' + fmt.date(m.current && d.lastDate)) : null),
          h('td', { class: 'num' }, fmt.money(m.net)), h('td', { class: 'num' }, m.meta ? fmt.money(m.meta) : '—'),
          h('td', { class: 'num' }, m.avance == null ? '—' : ui.chip(fmt.pct(m.avance), m.current ? 'muted' : App.tone(m.avance))),
          h('td', { class: 'num' }, m.clients == null ? '—' : fmt.num(m.clients)), h('td', { class: 'num' }, fmt.num(m.docs)), h('td', { class: 'num' }, m.days),
          h('td', { class: 'num' }, m.current ? h('span', { class: 'cell-sub' }, 'parcial') : (before && !before.current ? varText(m.net, before.net) : '—')));
      });
      root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Detalle mensual'), h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['Mes', 'Venta', 'Meta', 'Cumplimiento', 'Clientes', 'Documentos', 'Días con venta', 'vs mes anterior'].map(function (t, i) { return h('th', { class: i ? 'num' : '' }, t); }))), h('tbody', null, rows)))));
      if (cur && cur.current && prev) root.appendChild(h('p', { class: 'foot-note' }, 'El mes en curso es parcial: para comparar con el mes anterior a la misma fecha usa el resumen.'));
    }).catch(function (e) { ui.fail(root, e); });
  }

  // ---------- Oportunidades ----------
  function oppRows(o, multi) { return o.noBuy.rows; }

  function opportunitiesView(root, params) {
    ui.loading(root);
    var role = App.state.me.user.role, self = role === 'vendedor';
    var q = '/api/opportunities?' + (App.state.period ? 'period=' + App.state.period : '') + (params.vendor ? '&vendor=' + encodeURIComponent(params.vendor) : '');
    return api('GET', q).then(function (o) {
      App.state.periods = o.periods || App.state.periods; if (o.period) App.state.period = o.period; App.updatePeriodSelect();
      App.clear(root);
      root.appendChild(ui.pageHead(self ? 'Mi panel' : 'Análisis', self ? 'Mis oportunidades de venta' : 'Oportunidades de venta',
        'Período: ' + fmt.period(o.period || App.state.period || '') + ' · basado en las compras de los últimos 3 meses', vendorSelect('oportunidades', params.vendor, o.vendors, role === 'supervisor' ? 'Todo mi equipo' : 'Toda la empresa')));
      if (o.empty) { root.appendChild(h('div', { class: 'card empty' }, h('h3', null, 'Sin datos'), h('p', null, 'No hay vendedores para mostrar.'))); return; }
      if (o.needsHistory) {
        root.appendChild(h('div', { class: 'card empty' }, h('h3', null, 'Faltan ventas de meses anteriores'),
          h('p', null, 'Las oportunidades comparan lo que cada cliente compraba antes con lo que lleva este mes. Pide a administración cargar el historial de ventas (Cargar ventas, puedes subir varios meses a la vez).')));
        return;
      }
      var multi = !(o.scope.type === 'vendor');
      var cover = o.falta > 0 && o.noBuy.potential > 0 ? Math.min(1, o.noBuy.potential / o.falta) : null;
      root.appendChild(h('section', { class: 'kpis' },
        h('div', { class: 'card kpi opp-card' }, h('p', { class: 'kpi-label' }, 'Clientes que compraban y no han comprado este mes'), h('p', { class: 'opp-big' }, fmt.num(o.noBuy.count)),
          h('p', { class: 'opp-sub' }, 'Vale ' + fmt.money(o.noBuy.potential) + ' al mes en compras habituales')),
        h('div', { class: 'card kpi opp-card' }, h('p', { class: 'kpi-label' }, o.meta > 0 ? (o.falta > 0 ? 'Falta para tu meta' : 'Meta cumplida') : 'Meta del mes'),
          h('p', { class: 'opp-big' }, o.meta > 0 ? (o.falta > 0 ? fmt.money(o.falta) : '¡Lograda!') : 'Sin meta'),
          h('p', { class: 'opp-sub' }, cover != null ? 'Recuperando a esos clientes cubrirías cerca del ' + fmt.pct(cover) + ' de lo que falta' : (o.meta > 0 ? 'Vendido hasta hoy: ' + fmt.money(o.net) : 'Se define en Metas'))),
        h('div', { class: 'card kpi opp-card' }, h('p', { class: 'kpi-label' }, 'Clientes comprando menos de lo habitual'), h('p', { class: 'opp-big' }, o.declining.early ? '—' : fmt.num(o.declining.count)),
          h('p', { class: 'opp-sub' }, o.declining.early ? 'Se calcula desde el 30% del mes' : 'Brecha estimada de ' + fmt.money(o.declining.gap) + ' al mes'))));

      // --- sin compra este mes ---
      var filter = 'all';
      var tableBox = h('div');
      var chips = h('div', { class: 'chips-row' });
      function drawNoBuy() {
        App.clear(chips);
        [['all', 'Todos'], ['today', 'Ruta de hoy (' + o.routeToday.toLowerCase() + ')'], ['tomorrow', 'Ruta de mañana (' + o.routeTomorrow.toLowerCase() + ')']].forEach(function (f) {
          chips.appendChild(h('button', { class: 'chip-btn' + (filter === f[0] ? ' on' : ''), onclick: function () { filter = f[0]; drawNoBuy(); } }, f[1]));
        });
        var rows = o.noBuy.rows.filter(function (r) { return filter === 'all' || (filter === 'today' ? r.zona === o.routeToday : r.zona === o.routeTomorrow); });
        App.clear(tableBox);
        if (!rows.length) { tableBox.appendChild(h('p', { class: 'muted' }, filter === 'all' ? 'No hay clientes pendientes. ¡Buen trabajo!' : 'Ningún cliente pendiente en esa ruta.')); return; }
        tableBox.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
          h('thead', null, h('tr', null, ['Cliente', multi ? 'Vendedor' : null, 'Ruta', 'Última compra', 'Compra habitual / mes'].filter(Boolean).map(function (t, i, a) { return h('th', { class: i === a.length - 1 ? 'num' : '' }, t); }))),
          h('tbody', null, rows.map(function (r) {
            return h('tr', null,
              h('td', null, h('div', { class: 'cell-main' }, r.name), h('div', { class: 'cell-sub' }, r.rubro || '')),
              multi ? h('td', null, r.vendor) : null,
              h('td', null, r.zona ? h('span', { class: 'chip ' + (r.zona === o.routeToday ? 'tag-today' : r.zona === o.routeTomorrow ? 'tag-tomorrow' : '') }, r.zona.toLowerCase()) : '—'),
              h('td', null, fmt.date(r.last_buy), r.days_since != null ? h('div', { class: 'cell-sub' }, 'hace ' + r.days_since + ' días') : null),
              h('td', { class: 'num' }, fmt.money(r.monthly)));
          })))));
        if (o.noBuy.count > o.noBuy.rows.length) tableBox.appendChild(h('p', { class: 'cell-sub' }, 'Mostrando los ' + o.noBuy.rows.length + ' de mayor valor de ' + o.noBuy.count + '.'));
      }
      root.appendChild(h('section', { class: 'card' }, h('h3', null, 'Clientes por reactivar'),
        h('p', { class: 'muted' }, 'Compraron en los últimos 3 meses y todavía no compran en ' + fmt.period(o.period).split(' ')[0].toLowerCase() + '. Ordenados por lo que normalmente compran.'), chips, tableBox));
      drawNoBuy();

      // --- comprando menos ---
      if (!o.declining.early) {
        root.appendChild(h('section', { class: 'card' }, h('h3', null, 'Comprando menos de lo habitual'),
          h('p', { class: 'muted' }, 'Ya compraron este mes, pero llevan menos de la mitad de lo que corresponde según su promedio de los últimos 3 meses.'),
          o.declining.rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' },
            h('thead', null, h('tr', null, ['Cliente', multi ? 'Vendedor' : null, 'Ruta', 'Lleva este mes', 'Esperado a la fecha', 'Brecha mensual'].filter(Boolean).map(function (t, i, a) { return h('th', { class: i >= a.length - 3 ? 'num' : '' }, t); }))),
            h('tbody', null, o.declining.rows.map(function (r) {
              return h('tr', null, h('td', null, h('div', { class: 'cell-main' }, r.name), h('div', { class: 'cell-sub' }, r.rubro || '')), multi ? h('td', null, r.vendor) : null,
                h('td', null, r.zona ? r.zona.toLowerCase() : '—'), h('td', { class: 'num' }, fmt.money(r.cur)), h('td', { class: 'num' }, fmt.money(r.expected)), h('td', { class: 'num' }, fmt.money(r.gap)));
            })))) : h('p', { class: 'ok-text' }, '✔ Ningún cliente por debajo de su ritmo habitual.')));
      }

      // --- mix de familias ---
      if (o.mix) {
        root.appendChild(h('section', { class: 'card' }, h('h3', null, 'Familias por desarrollar'),
          h('p', { class: 'muted' }, 'Familias que pesan menos en tu venta que en el promedio de la empresa. El potencial es lo que sumarías al mes si las vendieras en la misma proporción.'),
          o.mix.length ? o.mix.map(function (m) {
            return h('div', { class: 'mix-row' }, h('div', { class: 'cell-main' }, m.family),
              h('div', { class: 'mix-bars' }, h('div', null, App.progress(m.mine / Math.max(m.company, 0.0001), ''), h('small', null, 'Tu mezcla ' + fmt.pct(m.mine, 1) + ' · empresa ' + fmt.pct(m.company, 1))), null),
              h('div', { class: 'num cell-main' }, '+' + fmt.short(m.potential) + ' / mes'));
          }) : h('p', { class: 'ok-text' }, '✔ Tu mezcla de familias está alineada con la de la empresa.')));
      }
    }).catch(function (e) { ui.fail(root, e); });
  }

  // ---------- Bloque para el panel principal del vendedor ----------
  App.opportunitiesTeaser = function (box, vendor) {
    api('GET', '/api/opportunities?' + (App.state.period ? 'period=' + App.state.period : '') + (vendor ? '&vendor=' + encodeURIComponent(vendor) : '')).then(function (o) {
      if (o.needsHistory || o.empty || !o.noBuy || !o.noBuy.count) return;
      var link = vendor ? '#/oportunidades/' + encodeURIComponent(vendor) : '#/oportunidades';
      box.appendChild(h('h2', { class: 'section-title' }, 'Oportunidades para esta semana'));
      box.appendChild(h('div', { class: 'card opp-card' },
        h('p', null, h('b', null, fmt.num(o.noBuy.count) + ' clientes'), ' que compraban y aún no compran este mes: ', h('b', null, fmt.money(o.noBuy.potential)), ' al mes en compras habituales.'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'tbl compact' }, h('tbody', null, o.noBuy.rows.slice(0, 5).map(function (r) {
          return h('tr', null, h('td', null, h('div', { class: 'cell-main' }, r.name), h('div', { class: 'cell-sub' }, (r.zona ? 'ruta ' + r.zona.toLowerCase() + ' · ' : '') + 'última compra hace ' + r.days_since + ' días')), h('td', { class: 'num' }, fmt.money(r.monthly) + ' / mes'));
        })))),
        h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: link }, 'Ver todas las oportunidades'))));
    }).catch(function () { });
  };

  App.views = App.views || {};
  App.views.history = historyView; App.views.opps = opportunitiesView;
})(window.App);
