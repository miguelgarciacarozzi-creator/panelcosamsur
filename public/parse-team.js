/* Lee la plantilla EQUIPO_COMERCIAL (Excel) en un Web Worker. */
importScripts('vendor/xlsx.mini.min.js');
self.onmessage = function (ev) {
  try {
    var wb = XLSX.read(ev.data.buffer, { type: 'array', dense: true, raw: true });
    var name = wb.SheetNames.filter(function (n) { return /equipo/i.test(n); })[0] || wb.SheetNames[0];
    var grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    var hi = -1, i;
    for (i = 0; i < Math.min(grid.length, 15); i++) { if (String(grid[i][0]).trim().toLowerCase() === 'codigo_vendedor') { hi = i; break; } }
    if (hi < 0) throw new Error('No encuentro la fila de encabezados (Codigo_Vendedor, Nombre_Vendedor…). Usa la plantilla «Equipo comercial».');
    var head = grid[hi].map(function (x) { return String(x).trim().toLowerCase(); });
    var col = function (n) { return head.indexOf(n); };
    var c = { code: col('codigo_vendedor'), name: col('nombre_vendedor'), zone: col('zona'), sup_name: col('nombre_supervisor'), email: col('email_vendedor'), sup_email: col('email_supervisor'), estado: col('estado_vendedor'), usuario: col('usuario_app') };
    var rows = [];
    for (i = hi + 1; i < grid.length; i++) {
      var g = grid[i], code = String(g[c.code] == null ? '' : g[c.code]).trim();
      if (!code) continue;
      var o = {};
      Object.keys(c).forEach(function (k) { o[k] = c[k] >= 0 ? String(g[c[k]] == null ? '' : g[c[k]]).trim() : ''; });
      if (/^\d{1,3}$/.test(code)) o.code = ('000' + code).slice(-3); else o.code = code;
      rows.push(o);
    }
    if (!rows.length) throw new Error('La plantilla no trae filas.');
    self.postMessage({ type: 'done', result: { rows: rows } });
  } catch (e) { self.postMessage({ type: 'error', message: String(e && e.message || e) }); }
};
