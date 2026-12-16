/* Arranque, inicio de sesión, menú por rol y enrutador. */
'use strict';
(function (App) {
  var h = App.h, api = App.api, fmt = App.fmt;
  App.state = { me: null, period: null, periods: [] };
  var root = document.getElementById('app');

  var NAV = [
    { id: 'resumen', label: function (r) { return r === 'vendedor' ? 'Mi panel' : r === 'supervisor' ? 'Mi equipo' : 'Resumen'; }, view: 'dashboard', usesPeriod: true, show: function () { return true; } },
    { id: 'oportunidades', label: function (r) { return r === 'vendedor' ? 'Mis oportunidades' : 'Oportunidades'; }, view: 'opps', usesPeriod: true, show: function () { return true; } },
    { id: 'historial', label: function (r) { return r === 'vendedor' ? 'Mi historia' : 'Historial'; }, view: 'history', show: function () { return true; } },
    { id: 'vendedores', label: function () { return 'Vendedores'; }, view: 'vendors', usesPeriod: true, show: function (m) { return m.user.role !== 'vendedor'; } },
    { id: 'concursos', label: function () { return 'Concursos'; }, view: 'contests', show: function () { return true; } },
    { id: 'cargar', label: function () { return 'Venta diaria'; }, view: 'upload', show: function (m) { return m.can.upload; }, group: 'Gestión' },
    { id: 'cargar-historial', label: function () { return 'Cargar historial'; }, view: 'uploadHist', show: function (m) { return m.can.upload; }, group: 'Gestión' },
    { id: 'metas', label: function () { return 'Metas'; }, view: 'metas', usesPeriod: true, show: function (m) { return m.can.metas; }, group: 'Gestión' },
    { id: 'calendario', label: function () { return 'Calendario'; }, view: 'calendar', usesPeriod: true, show: function (m) { return m.can.calendar; }, group: 'Gestión' },
    { id: 'cartera', label: function () { return 'Cartera de clientes'; }, view: 'master', show: function (m) { return m.can.upload; }, group: 'Gestión' },
    { id: 'empresa', label: function () { return 'Datos de la empresa'; }, view: 'company', show: function (m) { return m.can.team_edit; }, group: 'Gestión' },
    { id: 'equipo', label: function () { return 'Equipo comercial'; }, view: 'team', show: function (m) { return m.can.team_view; }, group: 'Gestión' },
    { id: 'publicaciones', label: function () { return 'Publicaciones'; }, view: 'cargas', show: function (m) { return m.can.upload; }, group: 'Control' },
    { id: 'auditoria', label: function () { return 'Auditoría'; }, view: 'audit', show: function (m) { return m.can.audit; }, group: 'Control' },
    { id: 'sistema', label: function () { return 'Sistema'; }, view: 'system', show: function (m) { return m.can.system; }, group: 'Control' },
    { id: 'cuenta', label: function () { return 'Mi cuenta'; }, view: 'account', show: function () { return true; }, group: 'Cuenta' },
  ];

  // ---------- marca ----------
  App.state.brand = { company: '', rut: '', address: '', title: '' };
  function brandTitle() { return App.state.brand.title || 'Panel de ventas'; }
  function applyBrand(b) {
    if (b) App.state.brand = b;
    var br = App.state.brand;
    document.title = brandTitle() + (br.company ? ' · ' + br.company : '');
  }
  App.applyBrand = applyBrand;
  function loadBrand() { return api('GET', '/api/branding').then(applyBrand).catch(function () { applyBrand(); }); }
  function creatorTag() { return h('p', { class: 'creator' }, 'Plataforma creada por ', h('b', null, 'CRMC')); }

  // ---------- login ----------
  function loginScreen() {
    App.state.me = null;
    App.clear(root);
    document.body.className = 'login-page';
    var user = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', required: true, id: 'lu' });
    var pass = h('input', { type: 'password', autocomplete: 'current-password', required: true, id: 'lp' });
    var err = h('p', { class: 'form-err', role: 'alert' });
    var btn = h('button', { class: 'btn primary wide', type: 'submit' }, 'Ingresar');
    var form = h('form', { class: 'login-card', onsubmit: function (e) {
      e.preventDefault(); err.textContent = '';
      App.busy(btn, api('POST', '/api/login', { username: user.value, password: pass.value })).then(boot).catch(function (er) { err.textContent = er.message; });
    } }, App.state.brand.company ? h('p', { class: 'brand-mini' }, App.state.brand.company) : null, h('h1', null, brandTitle()), App.state.brand.rut ? h('p', { class: 'brand-sub' }, 'RUT ' + App.state.brand.rut) : null, h('p', { class: 'muted' }, 'Ingresa con tu usuario y clave.'),
      h('label', { class: 'field' }, h('span', null, 'Usuario'), user), h('label', { class: 'field' }, h('span', null, 'Clave'), pass), err, btn);
    root.appendChild(h('main', { class: 'login-wrap' }, form, creatorTag()));
    user.focus();
    api('GET', '/api/setup-status').then(function (s) { if (s.needsSetup) setupForm(form); }).catch(function () { });
  }
  function setupForm(form) {
    var key = h('input', { type: 'password', required: true }), name = h('input', { type: 'text', required: true }), user = h('input', { type: 'text', required: true, value: 'dev' }), pass = h('input', { type: 'password', required: true, minlength: 6 });
    var err = h('p', { class: 'form-err', role: 'alert' });
    var box = h('form', { class: 'login-card setup', onsubmit: function (e) {
      e.preventDefault(); err.textContent = '';
      api('POST', '/api/setup', { setup_key: key.value, name: name.value, username: user.value, password: pass.value }).then(function () { App.toast('Usuario desarrollador creado. Ya puedes ingresar.', 'ok'); box.remove(); }).catch(function (er) { err.textContent = er.message; });
    } }, h('h2', null, 'Primera instalación'), h('p', { class: 'muted' }, 'Crea el usuario desarrollador usando la clave SETUP_KEY configurada en Cloudflare.'),
      h('label', { class: 'field' }, h('span', null, 'Clave de instalación'), key), h('label', { class: 'field' }, h('span', null, 'Tu nombre'), name), h('label', { class: 'field' }, h('span', null, 'Usuario'), user),
      h('label', { class: 'field' }, h('span', null, 'Clave nueva'), pass), err, h('button', { class: 'btn', type: 'submit' }, 'Crear desarrollador'));
    form.parentNode.appendChild(box);
  }
  App.onUnauthorized = function () { if (App.state.me) { App.state.me = null; loginScreen(); } };

  // ---------- layout ----------
  function allowedNav() { return NAV.filter(function (n) { return n.show(App.state.me); }); }

  function shell() {
    var me = App.state.me;
    document.body.className = 'app-page';
    App.clear(root);
    var nav = h('nav', { class: 'side-nav', 'aria-label': 'Principal' });
    var lastGroup = null;
    allowedNav().forEach(function (n) {
      if (n.group && n.group !== lastGroup) { nav.appendChild(h('p', { class: 'nav-group' }, n.group)); lastGroup = n.group; }
      nav.appendChild(h('a', { href: '#/' + n.id, class: 'nav-link', 'data-id': n.id }, n.label(me.user.role)));
    });
    var side = h('aside', { class: 'sidebar' }, h('div', { class: 'brand' }, App.state.brand.company ? h('p', { class: 'brand-mini' }, App.state.brand.company) : null, h('p', { class: 'brand-name' }, brandTitle()), (App.state.brand.rut || App.state.brand.address) ? h('p', { class: 'brand-sub' }, [App.state.brand.rut ? 'RUT ' + App.state.brand.rut : '', App.state.brand.address].filter(Boolean).join(' · ')) : null), nav,
      h('div', { class: 'side-foot' }, h('p', { class: 'who' }, me.user.name), h('p', { class: 'role' }, App.ROLE_LABEL[me.user.role]),
        h('button', { class: 'btn ghost small', onclick: logout }, 'Cerrar sesión'), creatorTag()));
    var sel = h('select', { id: 'period-select', 'aria-label': 'Período', onchange: function (e) { App.state.period = e.target.value; route(); } });
    var main = h('main', { class: 'main', id: 'main' },
      me.viewing_as ? h('div', { class: 'viewing' }, 'Estás viendo la plataforma como ', h('b', null, me.user.name + ' (' + App.ROLE_LABEL[me.user.role] + ')'), '  ',
        h('button', { class: 'btn small', onclick: function () { api('POST', '/api/view-as', { user_id: null }).then(function () { location.hash = '#/resumen'; location.reload(); }); } }, 'Volver a mi usuario')) : null,
      h('div', { class: 'topbar' }, h('div', { class: 'period-pick hidden', id: 'period-pick' }, h('span', null, 'Período'), sel)),
      h('div', { id: 'view' }));
    root.appendChild(h('div', { class: 'layout' }, side, main));
  }
  App.updatePeriodSelect = function () {
    var sel = document.getElementById('period-select'); if (!sel) return;
    var ps = App.state.periods.slice(); if (App.state.period && ps.indexOf(App.state.period) < 0) ps.unshift(App.state.period);
    App.clear(sel);
    ps.forEach(function (p) { sel.appendChild(h('option', { value: p, selected: p === App.state.period }, fmt.period(p))); });
    document.getElementById('period-pick').classList.toggle('hidden', ps.length < 1 || !App.state.usesPeriod);
  };

  // ---------- rutas ----------
  function route() {
    if (!App.state.me) return;
    var hash = location.hash.replace(/^#\/?/, '') || 'resumen';
    var parts = hash.split('/'), id = parts[0], param = parts[1] ? decodeURIComponent(parts[1]) : null;
    var allowed = allowedNav(), item = allowed.filter(function (n) { return n.id === id; })[0];
    var view = document.getElementById('view');
    if (!view) return;
    var params = {}, fn, activeId = id;
    if (id === 'vendedor' && App.state.me.user.role !== 'vendedor') { fn = App.views.dashboard; params.vendor = param; activeId = 'vendedores'; App.state.usesPeriod = true; }
    else if (item) {
      fn = App.views[item.view]; App.state.usesPeriod = !!item.usesPeriod;
      if (param && (id === 'historial' || id === 'oportunidades') && App.state.me.user.role !== 'vendedor') params.vendor = param;
    }
    else { location.hash = '#/resumen'; return; }
    document.querySelectorAll('.nav-link').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-id') === activeId); });
    App.updatePeriodSelect();
    window.scrollTo(0, 0);
    fn(view, params);
  }

  function logout() { api('POST', '/api/logout', {}).then(function () { location.hash = ''; loginScreen(); }); }

  function boot() {
    return loadBrand().then(function () { return api('GET', '/api/me'); }).then(function (me) {
      App.state.me = me; App.state.period = null;
      shell();
      route();
    }).catch(function () { loginScreen(); });
  }
  window.addEventListener('hashchange', route);
  boot();
})(window.App);
