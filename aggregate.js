/* Agrega las líneas del Excel del ERP (una fila = una línea de documento)
   en tablas compactas por día · vendedor · cliente / familia.
   Se usa en el navegador (parse-worker.js) y en Node (scripts/test-e2e.mjs). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CRMCAggregate = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var REQUIRED = ['TIDO', 'NUDO', 'ENDO', 'FEEMDO', 'KOFULIDO', 'NOKOFU', 'VALORNETO'];
  var OPTIONAL = ['NOKOEN', 'NOKOFM', 'NOKOMR', 'NOKORU', 'NOZONA', 'NULIDO'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // Acepta serial de Excel, Date, "2026-12-14" o "14-12-2026" / "14/12/2026"
  function toISO(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && isFinite(v)) {
      var d = new Date(Math.round((v - 25569) * 86400000));
      return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
    }
    if (v instanceof Date) {
      // SheetJS entrega fechas a medianoche local con un desfase de segundos: redondeamos al día más cercano
      var t = new Date(v.getTime() - v.getTimezoneOffset() * 60000 + 43200000);
      return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
    }
    var s = String(v).trim(), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/.exec(s))) return m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]);
    return null;
  }

  function str(v) { return v == null ? '' : String(v).trim(); }
  function num(v) {
    if (typeof v === 'number') return v;
    if (v == null || v === '') return 0;
    var n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
    return isFinite(n) ? n : 0;
  }
  function r2(x) { return Math.round(x * 100) / 100; }

  function checkColumns(headers) {
    var set = {};
    headers.forEach(function (h) { set[h] = 1; });
    return REQUIRED.filter(function (c) { return !set[c]; });
  }

  function createAggregator() {
    var cd = new Map(), fd = new Map(), clients = new Map(), vendors = new Map();
    var perDate = new Map(), docTypes = {}, seen = new Set();
    var skipped = 0, dupes = 0, netTotal = 0, ncvTotal = 0, noClient = 0, rowsN = 0;

    function add(rows) {
    rowsN += rows.length;

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var date = toISO(r.FEEMDO);
      var vcode = str(r.KOFULIDO);
      if (!date) { skipped++; continue; }
      if (!vcode) vcode = 'SIN';
      var tido = str(r.TIDO), nudo = str(r.NUDO);

      // Línea repetida (mismo documento y número de línea) → se ignora
      if (r.NULIDO !== undefined) {
        var lk = tido + '|' + nudo + '|' + str(r.NULIDO);
        if (seen.has(lk)) { dupes++; continue; }
        seen.add(lk);
      }

      var net = num(r.VALORNETO);
      var cid = str(r.ENDO) || 'SIN-CLIENTE';
      if (cid === 'SIN-CLIENTE') noClient++;
      var isNcv = tido === 'NCV';

      docTypes[tido] = (docTypes[tido] || 0) + 1;
      netTotal += net;
      if (isNcv) ncvTotal += net;

      if (!vendors.has(vcode)) vendors.set(vcode, str(r.NOKOFU) || vcode);

      var k = date + '|' + vcode + '|' + cid;
      var a = cd.get(k);
      if (!a) { a = { date: date, v: vcode, c: cid, net: 0, ncv: 0, docs: new Set(), lines: 0 }; cd.set(k, a); }
      a.net += net; a.lines++;
      if (isNcv) a.ncv += net; else a.docs.add(tido + nudo);

      var fam = str(r.NOKOFM) || 'SIN FAMILIA', brand = str(r.NOKOMR) || 'SIN MARCA';
      var fk = date + '|' + vcode + '|' + fam + '|' + brand;
      var f = fd.get(fk);
      if (!f) { f = { date: date, v: vcode, fam: fam, brand: brand, net: 0 }; fd.set(fk, f); }
      f.net += net;

      if (!clients.has(cid)) clients.set(cid, [cid, str(r.NOKOEN), str(r.NOKORU), str(r.NOZONA)]);

      var p = perDate.get(date);
      if (!p) { p = { date: date, lines: 0, net: 0 }; perDate.set(date, p); }
      p.lines++; p.net += net;
    }

    }

    function finish() {
    var dates = Array.from(perDate.values()).sort(function (x, y) { return x.date < y.date ? -1 : 1; });
    dates.forEach(function (d) { d.net = r2(d.net); });

    // Días con muy pocas líneas respecto de la mediana (posible carga incompleta)
    var lowDays = [], lastPartial = false;
    if (dates.length >= 3) {
      var ls = dates.map(function (d) { return d.lines; }).sort(function (x, y) { return x - y; });
      var med = ls[Math.floor(ls.length / 2)];
      dates.forEach(function (d) { if (d.lines < med * 0.35) lowDays.push(d.date); });
      lastPartial = lowDays.indexOf(dates[dates.length - 1].date) >= 0;
    }

    var warnings = [];
    if (dupes) warnings.push(dupes + ' líneas repetidas fueron ignoradas.');
    if (skipped) warnings.push(skipped + ' filas sin fecha válida fueron omitidas.');
    if (noClient) warnings.push(noClient + ' líneas sin cliente (ENDO vacío).');
    if (vendors.has('SIN')) warnings.push('Hay líneas sin código de vendedor; quedaron como "SIN".');
    lowDays.forEach(function (d) { warnings.push('El día ' + d + ' tiene muy pocas líneas respecto de los demás: revisa que la carga esté completa.'); });

    return {
      dates: dates,
      cd: Array.from(cd.values()).map(function (a) { return [a.date, a.v, a.c, r2(a.net), r2(a.ncv), a.docs.size, a.lines]; }),
      fd: Array.from(fd.values()).map(function (f) { return [f.date, f.v, f.fam, f.brand, r2(f.net)]; }),
      clients: Array.from(clients.values()),
      vendors: Array.from(vendors.entries()),
      summary: {
        rows: rowsN, used: rowsN - skipped - dupes, skipped: skipped, dupes: dupes,
        net_total: r2(netTotal), ncv_total: r2(ncvTotal), doc_types: docTypes,
        low_days: lowDays, last_partial: lastPartial
      },
      warnings: warnings
    };
    }
    return { add: add, finish: finish };
  }

  function aggregate(rows) { var a = createAggregator(); a.add(rows); return a.finish(); }

  return { aggregate: aggregate, createAggregator: createAggregator, checkColumns: checkColumns, toISO: toISO, REQUIRED: REQUIRED, OPTIONAL: OPTIONAL };
});
