/* Lee el Excel en un Web Worker para no congelar la pantalla. */
importScripts('vendor/xlsx.mini.min.js', 'aggregate.js');

self.onmessage = function (ev) {
  try {
    var buf = ev.data.buffer;
    self.postMessage({ type: 'progress', text: 'Leyendo archivo Excel…' });
    var wb = XLSX.read(buf, { type: 'array', dense: true, cellDates: false, raw: true });
    var ws = wb.Sheets[wb.SheetNames[0]];
    self.postMessage({ type: 'progress', text: 'Convirtiendo filas…' });
    var rows = XLSX.utils.sheet_to_json(ws, { raw: true, defval: '' });
    if (!rows.length) throw new Error('La primera hoja del Excel está vacía.');
    var missing = CRMCAggregate.checkColumns(Object.keys(rows[0]));
    if (missing.length) throw new Error('Faltan columnas obligatorias: ' + missing.join(', ') + '.');
    self.postMessage({ type: 'progress', text: 'Calculando venta por día, vendedor y cliente…' });
    var result = CRMCAggregate.aggregate(rows);
    self.postMessage({ type: 'done', result: result });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e && e.message || e) });
  }
};
