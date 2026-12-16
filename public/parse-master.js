/* Lee la maestra de clientes del ERP (CSV con ; y comillas, 134 columnas) en un Web Worker.
   Devuelve un registro por cliente: [id, nombre, giro, vendedor dueño, vendedor web, bloqueado]. */
self.onmessage = function (ev) {
  try {
    var buf = ev.data.buffer;
    self.postMessage({ type: 'progress', text: 'Leyendo archivo…' });
    var text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { text = new TextDecoder('windows-1252').decode(buf); }
    var lines = text.split(/\r?\n/), hi = -1, i;
    for (i = 0; i < Math.min(lines.length, 20); i++) { if (lines[i].indexOf('KOEN') >= 0 && lines[i].indexOf('KOFUEN') >= 0) { hi = i; break; } }
    if (hi < 0) throw new Error('No encuentro las columnas KOEN y KOFUEN. Debe ser la «Cartera de clientes» exportada del ERP.');
    var delim = lines[hi].split(';').length > lines[hi].split('\t').length ? ';' : '\t';
    function split(line) {
      var out = [], cur = '', q = false, c, k;
      for (k = 0; k < line.length; k++) {
        c = line.charAt(k);
        if (q) { if (c === '"') { if (line.charAt(k + 1) === '"') { cur += '"'; k++; } else q = false; } else cur += c; }
        else if (c === '"') q = true; else if (c === delim) { out.push(cur); cur = ''; } else cur += c;
      }
      out.push(cur); return out;
    }
    var head = split(lines[hi]).map(function (x) { return x.trim().toUpperCase(); });
    var ix = function (n) { return head.indexOf(n); };
    var iK = ix('KOEN'), iT = ix('TIPOSUC'), iN = ix('NOKOEN'), iG = ix('GIEN'), iV = ix('KOFUEN'), iW = ix('KOFUWEB'), iB = ix('BLOQUEADO');
    if (iK < 0 || iV < 0) throw new Error('Faltan las columnas KOEN o KOFUEN.');
    var real = function (v) { return /^\d{3}$/.test(v) && v !== '900'; };
    var map = Object.create(null), n = 0, bad = 0;
    self.postMessage({ type: 'progress', text: 'Procesando clientes…' });
    for (i = hi + 1; i < lines.length; i++) {
      var ln = lines[i]; if (!ln || ln.length < 10) continue;
      var f = split(ln); var id = (f[iK] || '').trim(); if (!id) { bad++; continue; }
      var v = (f[iV] || '').trim(), w = iW >= 0 ? (f[iW] || '').trim() : '';
      var rec = { id: id, name: (f[iN] || '').trim(), giro: iG >= 0 ? (f[iG] || '').trim() : '', v: v, w: w, b: iB >= 0 && (f[iB] || '').trim() === '1' ? 1 : 0, p: iT >= 0 && (f[iT] || '').trim() === 'P' ? 1 : 0 };
      n++;
      var old = map[id];
      // un cliente puede tener sucursales con distinto vendedor: manda la casa matriz si tiene vendedor real; si no, la primera sucursal con vendedor real
      if (!old || (!real(old.v) && real(rec.v)) || (real(rec.v) === real(old.v) && rec.p && !old.p)) {
        if (old && !real(rec.w) && real(old.w)) rec.w = old.w;
        if (old && old.b === 0 && rec.b === 1 && real(old.v) === real(rec.v)) rec.b = 0;
        map[id] = rec;
      } else if (!real(old.w) && real(rec.w)) old.w = rec.w;
    }
    var rows = [], conv = 0, noOwner = 0;
    for (var k in map) { var r = map[k]; rows.push([r.id, r.name, r.giro, r.v, r.w, r.b]); if (real(r.v)) conv++; else noOwner++; }
    if (!rows.length) throw new Error('El archivo no trae clientes.');
    self.postMessage({ type: 'done', result: { rows: rows, lines: n, withOwner: conv, noOwner: noOwner } });
  } catch (e) { self.postMessage({ type: 'error', message: String(e && e.message || e) }); }
};
