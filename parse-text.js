/* Lee TXT/CSV grandes por partes (sin cargar todo en memoria). Detecta separador, codificación y formato de decimales. */
importScripts('aggregate.js');

function splitLine(line, d) {
  if (line.indexOf('"') < 0) return line.split(d);
  var out = [], cur = '', q = false;
  for (var i = 0; i < line.length; i++) {
    var c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur); return out;
}
function parseAmount(s, mode) {
  s = String(s).trim(); if (!s) return 0;
  var neg = false;
  if (s.charAt(s.length - 1) === '-') { neg = true; s = s.slice(0, -1); }
  if (s.charAt(0) === '(' && s.charAt(s.length - 1) === ')') { neg = true; s = s.slice(1, -1); }
  if (mode === 'comma') s = s.replace(/\./g, '').replace(',', '.');
  else if (mode === 'point') s = s.replace(/,/g, '');
  var n = parseFloat(s); if (!isFinite(n)) return 0;
  return neg ? -Math.abs(n) : n;
}
function amountMode(samples) {
  var comma = 0, point = 0;
  samples.forEach(function (s) { if (/,\d{1,4}$/.test(s)) comma++; else if (/\.\d{1,2}$|\.\d{4,}$/.test(s) && s.indexOf(',') < 0) point++; });
  if (comma) return 'comma';
  if (point) return 'point';
  // sin decimales visibles: un punto con 3 dígitos es separador de miles
  return samples.some(function (s) { return /^-?\d{1,3}(\.\d{3})+$/.test(s); }) ? 'comma' : 'point';
}

self.onmessage = async function (ev) {
  try {
    var file = ev.data.file, size = file.size;
    self.postMessage({ type: 'progress', text: 'Leyendo archivo de texto…' });
    // codificación: UTF-8 si es válido, si no Windows-1252 (típico de ERP)
    var head = new Uint8Array(await file.slice(0, 262144).arrayBuffer()), enc = 'utf-8';
    try { new TextDecoder('utf-8', { fatal: true }).decode(head); } catch (e) {
      // un corte en medio de un carácter multibyte no cuenta: probar sin los últimos 4 bytes
      try { new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, Math.max(0, head.length - 4))); } catch (e2) { enc = 'windows-1252'; }
    }
    var dec = new TextDecoder(enc), reader = file.stream().getReader();
    var agg = CRMCAggregate.createAggregator(), buf = '', header = null, delim = null, mode = null, samples = [], pending = [], read = 0, lastP = 0, rowsRead = 0, vIdx = -1;
    var cols = null, fromVaneli = false;

    function toRow(parts) { var o = {}; for (var i = 0; i < cols.length; i++) if (cols[i]) o[cols[i]] = parts[i] === undefined ? '' : parts[i]; return o; }
    function flush(force) {
      if (!pending.length) return;
      if (mode === null) {
        if (!force && samples.length < 300) return;
        mode = amountMode(samples);
      }
      var rows = pending; pending = [];
      for (var i = 0; i < rows.length; i++) {
        var v = parseAmount(rows[i].VALORNETO, mode);
        // en la exportación histórica las notas de crédito vienen en positivo: se restan
        if (fromVaneli && String(rows[i].TIDO).trim() === 'NCV') v = -Math.abs(v);
        rows[i].VALORNETO = v;
      }
      agg.add(rows);
    }
    function handle(line) {
      if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
      if (!line.trim()) return;
      if (!header) {
        line = line.replace(/^﻿/, '');
        var best = '\t', bc = -1;
        ['\t', ';', '|', ',', ' '].forEach(function (d) { var c = line.split(d).length; if (c > bc && c > 2) { bc = c; best = d; } });
        delim = best;
        cols = splitLine(line, delim).map(function (x) { return x.trim().replace(/^"|"$/g, '').toUpperCase(); });
        // Equivalencias de la exportación histórica: venta neta = VANELI; nombres de familia/marca/rubro/ruta distintos
        var ALIAS = { NOKOFM: 'NOFMPR', NOKOMR: 'NOMRPR', NOKORU: 'NORUEN', NOZONA: 'NOKOZO' };
        Object.keys(ALIAS).forEach(function (k) { if (cols.indexOf(k) < 0 && cols.indexOf(ALIAS[k]) >= 0) cols[cols.indexOf(ALIAS[k])] = k; });
        if (cols.indexOf('VALORNETO') < 0 && cols.indexOf('VANELI') >= 0) { cols[cols.indexOf('VANELI')] = 'VALORNETO'; fromVaneli = true; }
        var missing = CRMCAggregate.checkColumns(cols);
        if (missing.length) throw new Error('Faltan columnas obligatorias: ' + missing.join(', ') + '. Revisa que la primera línea tenga los nombres de columna.');
        header = true; vIdx = cols.indexOf('VALORNETO'); return;
      }
      var parts = splitLine(line, delim);
      if (mode === null && samples.length < 300 && parts[vIdx] !== undefined) samples.push(String(parts[vIdx]).trim());
      pending.push(toRow(parts)); rowsRead++;
      if (pending.length >= 20000) flush(false);
    }

    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      read += r.value.length;
      buf += dec.decode(r.value, { stream: true });
      var nl, start = 0;
      while ((nl = buf.indexOf('\n', start)) >= 0) { handle(buf.slice(start, nl)); start = nl + 1; }
      buf = buf.slice(start);
      var now = Date.now();
      if (now - lastP > 400) { lastP = now; self.postMessage({ type: 'progress', text: 'Leyendo… ' + Math.round(read * 100 / size) + '% · ' + rowsRead.toLocaleString('es-CL') + ' líneas' }); }
    }
    buf += dec.decode();
    if (buf) handle(buf);
    if (!header) throw new Error('El archivo está vacío.');
    flush(true);
    if (!rowsRead) throw new Error('No se encontraron líneas de venta en el archivo.');
    self.postMessage({ type: 'progress', text: 'Calculando venta por día, vendedor y cliente…' });
    var result = agg.finish();
    if (fromVaneli) result.warnings.unshift('Se usó VANELI (neto de la línea) como venta neta y las notas de crédito (NCV) se restaron.');
    result.warnings.unshift('Archivo de texto leído: separador ' + (delim === '\t' ? 'tabulación' : '«' + delim + '»') + ', decimales con ' + (mode === 'comma' ? 'coma' : 'punto') + ', codificación ' + enc + '.');
    self.postMessage({ type: 'done', result: result });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e && e.message || e) });
  }
};
