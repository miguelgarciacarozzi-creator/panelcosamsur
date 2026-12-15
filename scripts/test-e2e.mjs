// Prueba de extremo a extremo contra `wrangler dev` (puerto 8799):
//   node scripts/test-e2e.mjs ruta/al/excel.xlsx
import { createRequire } from 'module';
import { performance } from 'perf_hooks';
const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
import fs from 'fs';
const AGG = (() => { const m = { exports: {} }; new Function('module', fs.readFileSync(new URL('../public/aggregate.js', import.meta.url), 'utf8'))(m); return m.exports; })();

const BASE = process.env.BASE || 'http://localhost:8799';
const file = process.argv[2];
let fails = 0;
const ok = (c, msg) => { console.log((c ? '  ✔ ' : '  ✘ ') + msg); if (!c) fails++; };

class Client {
  constructor() { this.cookie = ''; }
  async call(method, path, body) {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    let data = null; try { data = await r.json(); } catch {}
    return { status: r.status, data };
  }
}

console.log('1) Leyendo y agregando el Excel…');
let t = performance.now();
const wb = XLSX.read(await (await import('fs/promises')).readFile(file), { type: 'buffer', dense: true });
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: true, defval: '' });
const agg = AGG.aggregate(rows);
console.log(`   ${rows.length} filas · ${agg.cd.length} cd · ${agg.fd.length} fd · ${agg.vendors.length} vendedores · ${((performance.now() - t) / 1000).toFixed(1)}s`);
console.log('   resumen:', JSON.stringify(agg.summary), agg.warnings);
ok(AGG.checkColumns(Object.keys(rows[0])).length === 0, 'columnas obligatorias presentes');

const dev = new Client();
console.log('2) Instalación y login');
let r = await dev.call('POST', '/api/setup', { setup_key: 'mala', username: 'dev', name: 'Dev', password: 'secreto1' });
ok(r.status === 403, 'setup con clave incorrecta rechazado');
r = await dev.call('POST', '/api/setup', { setup_key: 'clave-local-prueba-123', username: 'dev', name: 'Desarrollador', password: 'secreto1' });
ok(r.status === 200, 'setup inicial OK');
r = await dev.call('POST', '/api/setup', { setup_key: 'clave-local-prueba-123', username: 'dev2', name: 'X', password: 'secreto1' });
ok(r.status === 403, 'segundo setup rechazado');
r = await dev.call('GET', '/api/dashboard');
ok(r.status === 401, 'sin sesión → 401');
r = await dev.call('POST', '/api/login', { username: 'dev', password: 'secreto1' });
ok(r.status === 200, 'login dev');

console.log('3) Carga del Excel');
r = await dev.call('POST', '/api/cargas', { filename: 'venta_diaria_diciembre.xlsx', dates: agg.dates.map((d) => d.date), rows_src: agg.summary.rows, net_total: agg.summary.net_total, last_partial: agg.summary.last_partial });
const cid = r.data.id; ok(!!cid, 'carga creada #' + cid);
const CH = 1500;
t = performance.now();
for (let i = 0; i < agg.cd.length; i += CH) await dev.call('POST', `/api/cargas/${cid}/chunk`, { cd: agg.cd.slice(i, i + CH) });
for (let i = 0; i < agg.fd.length; i += CH) await dev.call('POST', `/api/cargas/${cid}/chunk`, { fd: agg.fd.slice(i, i + CH) });
for (let i = 0; i < agg.clients.length; i += CH) await dev.call('POST', `/api/cargas/${cid}/chunk`, { clients: agg.clients.slice(i, i + CH) });
await dev.call('POST', `/api/cargas/${cid}/chunk`, { vendors: agg.vendors });
console.log(`   chunks subidos en ${((performance.now() - t) / 1000).toFixed(1)}s`);
r = await dev.call('POST', `/api/cargas/${cid}/publish`);
ok(r.status === 200, 'publicada: ' + JSON.stringify(r.data));

console.log('4) Equipo, metas');
r = await dev.call('POST', '/api/users', { username: 'sup1', name: 'Supervisor Uno', role: 'supervisor', password: 'sup12345' });
const supId = r.data.id; ok(!!supId, 'supervisor creado');
for (const code of ['001', '002', '003', '004', '005']) await dev.call('PUT', '/api/vendors/' + code, { kind: 'vendedor', supervisor_id: supId, active: true });
r = await dev.call('POST', '/api/users/bulk-vendors');
ok(r.data.created.length === 22, 'usuarios de vendedores creados: ' + r.data.created.length);
const v011 = r.data.created.find((u) => u.username === 'v011'), v001 = r.data.created.find((u) => u.username === 'v001'), v010 = r.data.created.find((u) => u.username === 'v010');
const items = agg.vendors.filter(([c]) => /^\d{3}$/.test(c)).map(([c]) => ({ vendor_code: c, amount: 25000000 }));
items.push({ vendor_code: 'WEB', amount: 40000000 });
r = await dev.call('PUT', '/api/metas', { period: '2026-12', items });
ok(r.status === 200, 'metas guardadas');
r = await dev.call('POST', '/api/contests', { name: 'Fideos', metric: 'family', filter: 'PASTAS', start_date: '2026-12-01', end_date: '2026-12-31', target: 3000000, prize: 'Bono', sellers_see_ranking: false });
ok(r.status === 200, 'concurso creado');
await dev.call('POST', '/api/contests', { name: 'Venta total', metric: 'net', start_date: '2026-12-01', end_date: '2026-12-31', prize: 'Viaje' });

console.log('5) Cálculos (dev)');
r = await dev.call('GET', '/api/dashboard?period=2026-12');
const d = r.data;
const expected = 443285402 + 405 - 8897694;
ok(Math.round(d.kpis.net) === expected, `venta neta total = ${Math.round(d.kpis.net)} (esperado ${expected})`);
ok(d.daily.length === 11, 'días con venta: ' + d.daily.length);
console.log('   calendario:', JSON.stringify({ ...d.calendar, days: undefined }));
console.log('   kpis:', JSON.stringify(d.kpis));
ok(d.vendors.length >= 23, 'vendedores listados: ' + d.vendors.length);
ok(d.calendar.partialDay === true, 'último día detectado como parcial (14-dic)');
ok(d.calendar.totalW === 25 - 0 || d.calendar.totalW > 20, 'días hábiles del mes: ' + d.calendar.totalW);

console.log('6) Permisos por rol');
const ven = new Client(); await ven.call('POST', '/api/login', { username: 'v011', password: v011.password });
r = await ven.call('GET', '/api/dashboard?period=2026-12&vendor=010');
ok(r.data.scope.code === '011', 'vendedor pide vendor=010 y recibe solo el suyo (011)');
ok(!r.data.vendors, 'vendedor no recibe lista de vendedores');
const v011Net = Math.round(r.data.kpis.net);
const pv = d.vendors.find((v) => v.code === '011');
ok(v011Net === Math.round(pv.net), `venta v011 coincide con dashboard dev (${v011Net})`);
r = await ven.call('GET', '/api/team'); ok(r.status === 403, 'vendedor no accede a /api/team');
r = await ven.call('GET', '/api/metas?period=2026-12'); ok(r.status === 403, 'vendedor no accede a metas');
r = await ven.call('POST', '/api/cargas', { dates: ['2026-12-01'] }); ok(r.status === 403, 'vendedor no puede cargar ventas');
r = await ven.call('GET', '/api/audit'); ok(r.status === 403, 'vendedor no ve auditoría');
r = await ven.call('GET', '/api/contests');
ok(r.data.contests.every((c) => !c.rows && c.me), 'vendedor ve solo su posición en concursos (sin ranking)');
console.log('   concurso (vista vendedor):', JSON.stringify(r.data.contests.map((c) => ({ n: c.name, me: c.me }))));

const sup = new Client(); await sup.call('POST', '/api/login', { username: 'sup1', password: 'sup12345' });
r = await sup.call('GET', '/api/dashboard?period=2026-12');
ok(r.data.vendors.length === 5 && r.data.vendors.every((v) => ['001', '002', '003', '004', '005'].includes(v.code)), 'supervisor ve solo sus 5 vendedores');
r = await sup.call('GET', '/api/dashboard?period=2026-12&vendor=011');
ok(r.data.empty === true, 'supervisor no puede abrir un vendedor ajeno');
r = await sup.call('GET', '/api/dashboard?period=2026-12&vendor=003');
ok(r.data.scope.code === '003', 'supervisor abre vendedor de su equipo');

const bad = new Client();
r = await bad.call('POST', '/api/login', { username: 'v011', password: 'xxxxxxxx' }); ok(r.status === 401, 'contraseña incorrecta → 401');
for (let i = 0; i < 5; i++) r = await bad.call('POST', '/api/login', { username: 'v011', password: 'zzzzzzzz' });
r = await bad.call('POST', '/api/login', { username: 'v011', password: v011.password }); ok(r.status === 429, 'bloqueo tras 5 intentos fallidos');

console.log('7) Ver como + recarga idempotente');
r = await dev.call('POST', '/api/view-as', { user_id: v010.id ?? (await dev.call('GET', '/api/team')).data.users.find((u) => u.username === 'v010').id });
r = await dev.call('GET', '/api/me'); ok(r.data.viewing_as && r.data.user.role === 'vendedor', 'dev ve como vendedor');
r = await dev.call('GET', '/api/team'); ok(r.status === 403, 'mientras ve como vendedor, no tiene permisos de gestión');
await dev.call('POST', '/api/view-as', { user_id: null });
// subir de nuevo el mismo archivo no debe duplicar
r = await dev.call('POST', '/api/cargas', { filename: 'again.xlsx', dates: agg.dates.map((x) => x.date), rows_src: agg.summary.rows, net_total: agg.summary.net_total, last_partial: true });
const c2 = r.data.id;
for (let i = 0; i < agg.cd.length; i += CH) await dev.call('POST', `/api/cargas/${c2}/chunk`, { cd: agg.cd.slice(i, i + CH) });
for (let i = 0; i < agg.fd.length; i += CH) await dev.call('POST', `/api/cargas/${c2}/chunk`, { fd: agg.fd.slice(i, i + CH) });
r = await dev.call('POST', `/api/cargas/${c2}/publish`); ok(r.status === 200, 'recarga publicada');
r = await dev.call('GET', '/api/dashboard?period=2026-12');
ok(Math.round(r.data.kpis.net) === expected, 'tras recargar el mismo archivo el total no cambia');
// total inconsistente es rechazado
r = await dev.call('POST', '/api/cargas', { filename: 'x', dates: ['2026-12-01'], rows_src: 1, net_total: 999 });
await dev.call('POST', `/api/cargas/${r.data.id}/chunk`, { cd: [['2026-12-01', '001', 'X', 5, 0, 1, 1]] });
r = await dev.call('POST', `/api/cargas/${r.data.id}/publish`); ok(r.status === 409, 'carga con total inconsistente rechazada');

console.log(fails ? `\n${fails} FALLAS` : '\nTodo OK');
process.exit(fails ? 1 : 0);
