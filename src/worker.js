// Panel de ventas CRMC · API (Cloudflare Worker + D1)
// Toda la seguridad por rol vive aquí: el navegador nunca recibe datos que su rol no puede ver.

import { SCHEMA } from './schema.js';

const ROLES = ['dev', 'admin', 'jefe', 'supervisor', 'vendedor'];
const ROLE_LABEL = { dev: 'Desarrollador', admin: 'Administración', jefe: 'Jefe comercial', supervisor: 'Supervisor', vendedor: 'Vendedor' };
const SESSION_DAYS = 7;
const DEFAULT_ITER = 25000; // PBKDF2. Si tu plan Free de Workers muestra error 1102 al entrar, baja este valor.
const DEFAULT_HOLIDAYS = new Set(['2026-12-08', '2026-12-25', '2027-01-01']); // se pueden editar en Calendario

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- utilidades ----------
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const nowISO = () => new Date().toISOString();
const todayCL = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

async function sha256(text) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(text))); }

async function pbkdf2(password, saltHex, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
  return hex(bits);
}
async function hashPassword(env, password) {
  const iter = parseInt(env.PBKDF2_ITER || DEFAULT_ITER, 10);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: `pbkdf2$${iter}$${await pbkdf2(password, salt, iter)}` };
}
async function verifyPassword(password, salt, stored) {
  const [, iter, h] = stored.split('$');
  const calc = await pbkdf2(password, salt, parseInt(iter, 10));
  return timingSafeEqual(calc, h);
}
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function randomPassword(len = 8) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}
function cookie(name, value, req, maxAge) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}
function getCookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
async function body(req) {
  const ct = req.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw new HttpError(415, 'Se esperaba JSON.');
  try { return await req.json(); } catch { throw new HttpError(400, 'JSON inválido.'); }
}
const isPeriod = (p) => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
const ph = (arr) => '(' + arr.map(() => '?').join(',') + ')';

// ---------- acceso a datos ----------
const all = async (env, sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
const first = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).first();
const run = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).run();

async function audit(env, user, action, detail) {
  await run(env, 'INSERT INTO audit (at, user_id, username, action, detail) VALUES (?,?,?,?,?)',
    nowISO(), user ? user.id : null, user ? user.username : null, action, detail ? String(detail).slice(0, 500) : null);
}

// ---------- sesión y permisos ----------
async function getSession(env, req) {
  const sid = getCookie(req, 'sid');
  if (!sid) return null;
  const th = await sha256(sid);
  const s = await first(env, 'SELECT s.token_hash, s.user_id, s.view_as, s.expires_at FROM sessions s WHERE s.token_hash = ?', th);
  if (!s || s.expires_at < Date.now()) return null;
  const real = await first(env, 'SELECT id, username, name, role, vendor_code, active FROM users WHERE id = ?', s.user_id);
  if (!real || !real.active) return null;
  let eff = real;
  if (s.view_as && (real.role === 'dev' || real.role === 'admin')) {
    const t = await first(env, 'SELECT id, username, name, role, vendor_code, active FROM users WHERE id = ?', s.view_as);
    if (t && t.active && !(real.role === 'admin' && t.role === 'dev')) eff = t;
  }
  return { real, eff, viewing: eff.id !== real.id, th };
}
async function getBranding(env) {
  const rows = await all(env, "SELECT key, value FROM settings WHERE key LIKE 'brand_%'");
  const o = { company: '', rut: '', address: '', title: '' };
  for (const r of rows) o[r.key.slice(6)] = r.value;
  return o;
}

function permissions(role) {
  const mgmt = role === 'dev' || role === 'admin';
  return {
    see_all: mgmt || role === 'jefe',
    upload: mgmt,
    metas: mgmt || role === 'jefe',
    calendar: mgmt || role === 'jefe',
    contests_edit: mgmt || role === 'jefe',
    team_edit: mgmt,
    team_view: mgmt || role === 'jefe',
    audit: mgmt,
    system: role === 'dev',
    view_as: mgmt,
  };
}
function need(sess, perm) {
  if (!sess) throw new HttpError(401, 'Debes iniciar sesión.');
  if (!permissions(sess.eff.role)[perm]) throw new HttpError(403, 'Tu rol no tiene acceso a esta acción.');
}

// Códigos de vendedor que el usuario puede ver. null = todos.
async function scopeCodes(env, eff, params) {
  const vendorParam = params.get('vendor');
  const supParam = params.get('supervisor');
  if (eff.role === 'vendedor') return eff.vendor_code ? [eff.vendor_code] : [];
  if (eff.role === 'supervisor') {
    const rows = await all(env, 'SELECT code FROM vendors WHERE supervisor_id = ? AND active = 1', eff.id);
    const codes = rows.map((r) => r.code);
    if (vendorParam) return codes.includes(vendorParam) ? [vendorParam] : [];
    return codes;
  }
  if (vendorParam) return [vendorParam];
  if (supParam) {
    const rows = await all(env, 'SELECT code FROM vendors WHERE supervisor_id = ? AND active = 1', parseInt(supParam, 10));
    return rows.map((r) => r.code);
  }
  return null;
}

// ---------- calendario ----------
function monthBounds(period) {
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, '0')}`, days: last };
}
function defaultWeight(date) {
  if (DEFAULT_HOLIDAYS.has(date)) return 0;
  return new Date(date + 'T00:00:00Z').getUTCDay() === 0 ? 0 : 1;
}
async function calendarFor(env, period) {
  const b = monthBounds(period);
  const ov = await all(env, 'SELECT date, weight, note FROM calendar WHERE date BETWEEN ? AND ?', b.from, b.to);
  const map = new Map(ov.map((o) => [o.date, o]));
  const days = [];
  for (let d = 1; d <= b.days; d++) {
    const date = `${period}-${String(d).padStart(2, '0')}`;
    const o = map.get(date);
    days.push({ date, w: o ? o.weight : defaultWeight(date), custom: !!o, note: o ? o.note : (DEFAULT_HOLIDAYS.has(date) ? 'Feriado' : null) });
  }
  return days;
}
async function closedThrough(env) {
  const r = await first(env, "SELECT value FROM settings WHERE key = 'closed_through'");
  return r ? r.value : null;
}

function shiftPeriod(p, n) {
  const d = new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
// Calendario + último día cerrado de un período
async function periodInfo(env, period) {
  const b = monthBounds(period);
  const days = await calendarFor(env, period);
  const totalW = days.reduce((a, d) => a + d.w, 0);
  const lastRow = await first(env, 'SELECT MAX(date) d FROM sales_vd WHERE date BETWEEN ? AND ?', b.from, b.to);
  const lastDate = lastRow ? lastRow.d : null;
  const ct = await closedThrough(env);
  let closedDate = lastDate;
  if (ct) {
    if (ct.slice(0, 7) > period) closedDate = b.to;
    else if (ct.slice(0, 7) === period) closedDate = ct;
    else closedDate = lastDate;
  }
  if (closedDate && lastDate && closedDate > lastDate) closedDate = lastDate;
  const closedW = closedDate ? days.filter((d) => d.date <= closedDate).reduce((a, d) => a + d.w, 0) : 0;
  return { b, days, totalW, lastDate, closedDate, closedW };
}

function projection({ net, closedNet, meta, closedW, totalW }) {
  const remW = Math.max(0, totalW - closedW);
  const avg = closedW > 0 ? closedNet / closedW : 0;
  const proj = closedW > 0 ? closedNet + avg * remW : net;
  const falta = meta > 0 ? Math.max(0, meta - net) : 0;
  const idealToDate = meta > 0 && totalW > 0 ? meta * (closedW / totalW) : 0;
  return {
    net, closedNet, meta,
    avance: meta > 0 ? net / meta : null,
    proj, projPct: meta > 0 ? proj / meta : null,
    avgDaily: avg,
    falta,
    needPerDay: remW > 0 ? falta / remW : falta,
    pace: idealToDate > 0 ? closedNet / idealToDate : null,
  };
}

// ---------- panel principal ----------
async function dashboard(env, sess, url) {
  const eff = sess.eff;
  const params = url.searchParams;
  const periods = (await all(env, "SELECT DISTINCT substr(date,1,7) p FROM sales_vd ORDER BY p DESC")).map((r) => r.p);
  let period = params.get('period');
  if (!isPeriod(period)) period = periods[0] || todayCL().slice(0, 7);

  const codes = await scopeCodes(env, eff, params);
  const { b, days, totalW, lastDate, closedDate, closedW } = await periodInfo(env, period);

  const filt = codes ? ` AND vendor_code IN ${ph(codes)}` : '';
  const fp = codes || [];
  if (codes && codes.length === 0) {
    return json({ period, periods, empty: true, scope: scopeInfo(eff, params, null), calendar: { days, totalW, closedW, closedDate, lastDate } });
  }

  const single = codes && codes.length === 1;
  const zeroDates = JSON.stringify(days.filter((d) => d.w === 0 && closedDate && d.date <= closedDate).map((d) => d.date));
  const prevP = shiftPeriod(period, -1), pb = monthBounds(prevP);
  const prevTo = `${prevP}-${String(Math.min(lastDate ? +lastDate.slice(8) : 0, pb.days)).padStart(2, '0')}`;
  const stmts = [
    // 0 por vendedor
    env.DB.prepare(`SELECT vendor_code, SUM(net) net, SUM(CASE WHEN date <= ? AND date NOT IN (SELECT value FROM json_each(?)) THEN net ELSE 0 END) closed_net, SUM(ncv) ncv, SUM(docs) docs
                    FROM sales_vd WHERE date BETWEEN ? AND ?${filt} GROUP BY vendor_code`).bind(closedDate || '0000', zeroDates, b.from, b.to, ...fp),
    // 1 diario
    env.DB.prepare(`SELECT date, SUM(net) net, SUM(docs) docs FROM sales_vd WHERE date BETWEEN ? AND ?${filt} GROUP BY date ORDER BY date`).bind(b.from, b.to, ...fp),
    // 2 clientes activos por vendedor
    env.DB.prepare(`SELECT vendor_code, COUNT(*) n FROM (SELECT vendor_code, client_id, SUM(net) s FROM sales_cd WHERE date BETWEEN ? AND ?${filt}
                    GROUP BY vendor_code, client_id HAVING s > 0) GROUP BY vendor_code`).bind(b.from, b.to, ...fp),
    // 3 clientes activos únicos
    env.DB.prepare(`SELECT COUNT(*) n FROM (SELECT client_id, SUM(net) s FROM sales_cd WHERE date BETWEEN ? AND ?${filt} GROUP BY client_id HAVING s > 0)`).bind(b.from, b.to, ...fp),
    // 4 familias
    env.DB.prepare(`SELECT family, SUM(net) net FROM sales_fd WHERE date BETWEEN ? AND ?${filt} GROUP BY family HAVING net > 0 ORDER BY net DESC LIMIT 12`).bind(b.from, b.to, ...fp),
    // 5 marcas
    env.DB.prepare(`SELECT brand, SUM(net) net FROM sales_fd WHERE date BETWEEN ? AND ?${filt} GROUP BY brand HAVING net > 0 ORDER BY net DESC LIMIT 10`).bind(b.from, b.to, ...fp),
    // 6 mejores clientes
    env.DB.prepare(`SELECT s.client_id id, c.name, c.rubro, c.zona, SUM(s.net) net, SUM(s.docs) docs FROM sales_cd s LEFT JOIN clients c ON c.id = s.client_id
                    WHERE s.date BETWEEN ? AND ?${filt.replace('vendor_code', 's.vendor_code')} GROUP BY s.client_id ORDER BY net DESC LIMIT ?`).bind(b.from, b.to, ...fp, single ? 15 : 10),
    // 7 metas
    env.DB.prepare(`SELECT vendor_code, amount FROM metas WHERE period = ?${filt}`).bind(period, ...fp),
    // 8 vendedores
    env.DB.prepare(`SELECT v.code, v.name, v.kind, v.supervisor_id, u.name sup_name FROM vendors v LEFT JOIN users u ON u.id = v.supervisor_id WHERE v.active = 1${codes ? ` AND v.code IN ${ph(codes)}` : ''}`).bind(...fp),
    // 9 última carga
    env.DB.prepare(`SELECT id, filename, uploaded_at, uploaded_by, date_from, date_to FROM cargas WHERE status = 'publicada' ORDER BY id DESC LIMIT 1`),
    // 10-11 mes anterior (misma fecha y total)
    env.DB.prepare(`SELECT COALESCE(SUM(net),0) n FROM sales_vd WHERE date BETWEEN ? AND ?${filt}`).bind(pb.from, prevTo, ...fp),
    env.DB.prepare(`SELECT COALESCE(SUM(net),0) n FROM sales_vd WHERE date BETWEEN ? AND ?${filt}`).bind(pb.from, pb.to, ...fp),
    // 12 venta web atribuida a cada vendedor
    env.DB.prepare(`SELECT vendor_code, SUM(net) net FROM sales_web WHERE date BETWEEN ? AND ?${filt} GROUP BY vendor_code`).bind(b.from, b.to, ...fp),
  ];
  const res = (await env.DB.batch(stmts)).map((r) => r.results);
  const webBy = new Map(res[12].map((w) => [w.vendor_code, w.net]));

  const metaBy = new Map(res[7].map((m) => [m.vendor_code, m.amount]));
  const cliBy = new Map(res[2].map((m) => [m.vendor_code, m.n]));
  const salesBy = new Map(res[0].map((m) => [m.vendor_code, m]));
  const vlist = res[8];
  const known = new Set(vlist.map((v) => v.code));

  const rows = vlist.map((v) => {
    const s = salesBy.get(v.code) || { net: 0, closed_net: 0, ncv: 0, docs: 0 };
    const meta = metaBy.get(v.code) || 0;
    return { code: v.code, name: v.name, kind: v.kind, supervisor_id: v.supervisor_id, supervisor: v.sup_name, ncv: s.ncv, docs: s.docs, clients: cliBy.get(v.code) || 0, web: v.code === 'WEB' ? s.net : (webBy.get(v.code) || 0),
      ...projection({ net: s.net, closedNet: s.closed_net, meta, closedW, totalW }) };
  });
  // ventas de códigos que no están en la tabla de vendedores activos (p. ej. inactivos) también cuentan al total
  let tNet = 0, tClosed = 0, tNcv = 0, tDocs = 0;
  for (const s of res[0]) { tNet += s.net; tClosed += s.closed_net; tNcv += s.ncv; tDocs += s.docs; }
  let tMeta = 0;
  for (const m of res[7]) tMeta += m.amount;
  const clients = res[3][0] ? res[3][0].n : 0;
  const kp = projection({ net: tNet, closedNet: tClosed, meta: tMeta, closedW, totalW });

  const out = {
    period, periods, scope: scopeInfo(eff, params, single ? rows[0] : null),
    calendar: { days, totalW, closedW, remW: Math.max(0, totalW - closedW), closedDate, lastDate, partialDay: !!(lastDate && closedDate && lastDate > closedDate) },
    kpis: { ...kp, ncv: tNcv, docs: tDocs, clients, ticket: tDocs > 0 ? tNet / tDocs : 0 },
    daily: res[1].map((d) => ({ date: d.date, net: d.net, docs: d.docs })),
    families: res[4], brands: res[5], topClients: res[6],
    lastCarga: res[9][0] || null,
    compare: lastDate && res[11][0].n > 0 ? { prevPeriod: prevP, prevSame: res[10][0].n, prevTotal: res[11][0].n } : null,
  };
  if (!single && eff.role !== 'vendedor') {
    out.vendors = rows.sort((a, c) => c.net - a.net);
    if (permissions(eff.role).see_all) {
      const sups = await all(env, "SELECT id, name FROM users WHERE role = 'supervisor' AND active = 1");
      out.supervisors = sups.map((s) => {
        const team = rows.filter((r) => r.supervisor_id === s.id && r.kind === 'vendedor');
        const net = team.reduce((a, r) => a + r.net, 0), cn = team.reduce((a, r) => a + r.closedNet, 0), meta = team.reduce((a, r) => a + r.meta, 0);
        return { id: s.id, name: s.name, vendors: team.length, ...projection({ net, closedNet: cn, meta, closedW, totalW }) };
      }).filter((s) => s.vendors > 0).sort((a, c) => c.net - a.net);
      out.noSupervisor = rows.filter((r) => r.kind === 'vendedor' && !r.supervisor_id).length;
    }
  }
  return json(out);
}
function scopeInfo(eff, params, vendorRow) {
  if (vendorRow) return { type: 'vendor', label: vendorRow.name, code: vendorRow.code };
  if (eff.role === 'vendedor') return { type: 'vendor', label: eff.name, code: eff.vendor_code };
  if (eff.role === 'supervisor') return { type: 'team', label: 'Mi equipo' };
  return { type: 'company', label: 'Toda la empresa' };
}

// ---------- historial ----------
async function vendorChoices(env, eff, codes) {
  if (eff.role === 'vendedor') return [];
  return all(env, `SELECT code, name FROM vendors WHERE kind = 'vendedor' AND active = 1${codes ? ` AND code IN ${ph(codes)}` : ''} ORDER BY name`, ...(codes || []));
}
async function history(env, sess, url) {
  const eff = sess.eff;
  const codes = await scopeCodes(env, eff, url.searchParams);
  const vendors = await vendorChoices(env, eff, eff.role === 'supervisor' ? await scopeCodes(env, eff, new URLSearchParams()) : null);
  if (codes && codes.length === 0) return json({ months: [], vendors, scope: scopeInfo(eff, url.searchParams, null) });
  const filt = codes ? ` AND vendor_code IN ${ph(codes)}` : '';
  const fp = codes || [];
  const res = (await env.DB.batch([
    env.DB.prepare(`SELECT substr(date,1,7) p, SUM(net) net, SUM(ncv) ncv, SUM(docs) docs, COUNT(DISTINCT date) days, MAX(date) last FROM sales_vd WHERE 1=1${filt} GROUP BY p ORDER BY p DESC LIMIT 37`).bind(...fp),
    env.DB.prepare(`SELECT period p, SUM(amount) amount FROM metas WHERE 1=1${filt} GROUP BY period`).bind(...fp),
    codes ? env.DB.prepare(`SELECT p, COUNT(*) n FROM (SELECT substr(date,1,7) p, client_id, SUM(net) s FROM sales_cd WHERE 1=1${filt} GROUP BY p, client_id HAVING s > 0) GROUP BY p`).bind(...fp)
          : env.DB.prepare('SELECT 1 WHERE 0'),
    env.DB.prepare('SELECT MAX(date) d FROM sales_vd'),
  ])).map((r) => r.results);
  const meta = new Map(res[1].map((m) => [m.p, m.amount]));
  const cli = new Map(res[2].map((m) => [m.p, m.n]));
  const lastDate = res[3][0] ? res[3][0].d : null;
  const byP = new Map(res[0].map((m) => [m.p, m.net]));
  const curP = lastDate ? lastDate.slice(0, 7) : null;
  let yoySame = null;
  if (curP && byP.has(shiftPeriod(curP, -12))) {
    const py = shiftPeriod(curP, -12);
    const pi = await periodInfo(env, curP);
    const cd = pi.closedDate || lastDate;
    const q = `SELECT SUM(net) s FROM sales_vd WHERE date BETWEEN ? AND ?${filt}`;
    const [a, b] = await Promise.all([first(env, q, py + '-01', py + '-' + cd.slice(8, 10), ...fp), first(env, q, curP + '-01', cd, ...fp)]);
    yoySame = a && a.s ? { prev: a.s, cur: b ? b.s : 0, date: cd } : null;
  }
  const months = res[0].reverse().map((m) => ({
    yoy: byP.has(shiftPeriod(m.p, -12)) ? byP.get(shiftPeriod(m.p, -12)) : null,
    yoySame: m.p === curP ? yoySame : undefined,
    period: m.p, net: m.net, ncv: m.ncv, docs: m.docs, days: m.days, meta: meta.get(m.p) || 0,
    avance: meta.get(m.p) ? m.net / meta.get(m.p) : null, clients: codes ? (cli.get(m.p) || 0) : null,
    current: !!lastDate && m.p === lastDate.slice(0, 7),
  }));
  const single = codes && codes.length === 1 ? await first(env, 'SELECT code, name FROM vendors WHERE code = ?', codes[0]) : null;
  return json({ months, vendors, lastDate, scope: scopeInfo(eff, url.searchParams, single ? { code: single.code, name: single.name } : null) });
}

// ---------- comparativo año contra año ----------
async function ensureClientMonths(env, periods) {
  const done = new Set((await all(env, 'SELECT period FROM client_month_done')).map((r) => r.period));
  const todo = periods.filter((p) => !done.has(p));
  const batch = todo.slice(0, 6);
  for (const p of batch) {
    const from = p + '-01', to = p + '-31';
    await env.DB.batch([
      env.DB.prepare('DELETE FROM client_month WHERE period = ?').bind(p),
      env.DB.prepare('INSERT INTO client_month (period, vendor_code, client_id, net) SELECT ?, vendor_code, client_id, SUM(net) FROM sales_cd WHERE date BETWEEN ? AND ? GROUP BY vendor_code, client_id').bind(p, from, to),
      env.DB.prepare('INSERT OR REPLACE INTO client_month_done (period) VALUES (?)').bind(p),
    ]);
  }
  return todo.length - batch.length;
}

async function yoy(env, sess, url) {
  const eff = sess.eff;
  const codes = await scopeCodes(env, eff, url.searchParams);
  const vendors = await vendorChoices(env, eff, eff.role === 'supervisor' ? await scopeCodes(env, eff, new URLSearchParams()) : null);
  const scope = scopeInfo(eff, url.searchParams, null);
  if (codes && codes.length === 0) return json({ rows: [], years: [], vendors, scope });
  const last = await first(env, 'SELECT MAX(date) d, MIN(date) m FROM sales_vd');
  if (!last || !last.d) return json({ rows: [], years: [], vendors, scope });
  const maxY = +last.d.slice(0, 4), minY = +last.m.slice(0, 4);
  const years = []; for (let y = maxY; y > minY; y--) years.push(y);
  let year = parseInt(url.searchParams.get('year'), 10);
  if (!years.includes(year)) year = years[0] || maxY;
  const prev = year - 1;
  const filt = codes ? ` AND vendor_code IN ${ph(codes)}` : '';
  const fp = codes || [];
  const periods = []; for (let m = 1; m <= 12; m++) { const s = String(m).padStart(2, '0'); periods.push(prev + '-' + s, year + '-' + s); }
  const pending = await ensureClientMonths(env, periods.filter((p) => p <= last.d.slice(0, 7)));
  const [nets, cls, days] = (await env.DB.batch([
    env.DB.prepare(`SELECT substr(date,1,7) p, SUM(net) net FROM sales_vd WHERE date BETWEEN ? AND ?${filt} GROUP BY p`).bind(prev + '-01-01', year + '-12-31', ...fp),
    env.DB.prepare(`SELECT period p, COUNT(*) att, SUM(CASE WHEN s > 0 THEN 1 ELSE 0 END) buy FROM (SELECT period, client_id, SUM(net) s FROM client_month WHERE period BETWEEN ? AND ?${filt} GROUP BY period, client_id) GROUP BY period`).bind(prev + '-01', year + '-12', ...fp),
    env.DB.prepare('SELECT 1 WHERE 0'),
  ])).map((r) => r.results);
  const N = new Map(nets.map((r) => [r.p, r.net])), C = new Map(cls.map((r) => [r.p, r]));
  const curP = last.d.slice(0, 7);
  let same = null;
  if (curP.startsWith(String(year))) {
    const pi = await periodInfo(env, curP);
    const cd = pi.closedDate || last.d, py = shiftPeriod(curP, -12);
    const q = `SELECT SUM(net) s FROM sales_vd WHERE date BETWEEN ? AND ?${filt}`;
    const [a, b] = await Promise.all([first(env, q, py + '-01', py + '-' + cd.slice(8, 10), ...fp), first(env, q, curP + '-01', cd, ...fp)]);
    same = { date: cd, prev: a ? a.s : 0, cur: b ? b.s : 0 };
  }
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const s = String(m).padStart(2, '0'), pa = prev + '-' + s, pb = year + '-' + s;
    const cell = (p) => N.has(p) ? { net: N.get(p), att: C.has(p) ? C.get(p).att : null, buy: C.has(p) ? C.get(p).buy : null } : null;
    rows.push({ m, a: cell(pa), b: cell(pb), partial: pb === curP, same: pb === curP ? same : null });
  }
  return json({ year, prev, years, rows, pending, vendors, scope, lastDate: last.d });
}

// ---------- oportunidades de venta ----------
const noAccent = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
async function opportunities(env, sess, url) {
  const eff = sess.eff;
  const params = url.searchParams;
  const codes = await scopeCodes(env, eff, params);
  const vendors = await vendorChoices(env, eff, eff.role === 'supervisor' ? await scopeCodes(env, eff, new URLSearchParams()) : null);
  const scope = scopeInfo(eff, params, null);
  if (codes && codes.length === 0) return json({ empty: true, vendors, scope });
  const periods = (await all(env, 'SELECT DISTINCT substr(date,1,7) p FROM sales_vd ORDER BY p DESC')).map((r) => r.p);
  let period = params.get('period');
  if (!isPeriod(period)) period = periods[0] || todayCL().slice(0, 7);
  const info = await periodInfo(env, period);
  const elapsed = info.totalW > 0 ? info.closedW / info.totalW : 0;
  const from3 = shiftPeriod(period, -3) + '-01';
  const filt = codes ? ` AND s.vendor_code IN ${ph(codes)}` : '';
  const fp = codes || [];
  const hist = await first(env, 'SELECT COUNT(DISTINCT substr(date,1,7)) n FROM sales_vd WHERE date >= ? AND date < ?', from3, info.b.from);
  const monthsAvail = hist ? hist.n : 0;
  const dayName = (offset) => noAccent(new Date(Date.parse(todayCL() + 'T12:00:00Z') + offset * 86400000).toLocaleDateString('es-CL', { weekday: 'long', timeZone: 'UTC' }));
  const base = { period, periods, vendors, scope, monthsAvail, elapsed, routeToday: dayName(0), routeTomorrow: dayName(1), lastDate: info.lastDate };
  if (!monthsAvail) return json({ ...base, needsHistory: true });

  const vf = filt.replace(/s\./g, '');
  const stmts = [
    env.DB.prepare(`SELECT s.client_id id, c.name, c.rubro, c.zona, MAX(s.vendor_code) vendor,
        SUM(CASE WHEN s.date >= ?1 THEN s.net ELSE 0 END) cur,
        SUM(CASE WHEN s.date < ?1 THEN s.net ELSE 0 END) prev,
        COUNT(DISTINCT CASE WHEN s.date < ?1 AND s.net > 0 THEN substr(s.date,1,7) END) mbought,
        MAX(CASE WHEN s.net > 0 THEN s.date END) last_buy
      FROM sales_cd s LEFT JOIN clients c ON c.id = s.client_id
      WHERE s.date >= ?2 AND s.date <= ?3${filt} GROUP BY s.client_id`).bind(info.b.from, from3, info.b.to, ...fp),
    env.DB.prepare(`SELECT COALESCE(SUM(net),0) net FROM sales_vd WHERE date BETWEEN ? AND ?${vf}`).bind(info.b.from, info.b.to, ...fp),
    env.DB.prepare(`SELECT COALESCE(SUM(amount),0) meta FROM metas WHERE period = ?${vf}`).bind(period, ...fp),
    env.DB.prepare('SELECT code, name FROM vendors'),
  ];
  if (codes) {
    stmts.push(env.DB.prepare(`SELECT family, SUM(net) net FROM sales_fd s WHERE s.date >= ? AND s.date <= ?${filt} GROUP BY family HAVING net > 0`).bind(from3, info.b.to, ...fp));
    stmts.push(env.DB.prepare(`SELECT family, SUM(net) net FROM sales_fd WHERE date >= ? AND date <= ? AND vendor_code IN (SELECT code FROM vendors WHERE kind = 'vendedor' AND active = 1) GROUP BY family HAVING net > 0`).bind(from3, info.b.to));
  }
  const res = (await env.DB.batch(stmts)).map((r) => r.results);
  const vname = new Map(res[3].map((v) => [v.code, v.name]));
  const net = res[1][0].net, meta = res[2][0].meta;
  const falta = meta > 0 ? Math.max(0, meta - net) : 0;

  const noBuy = [], declining = [];
  const lastTs = info.lastDate ? Date.parse(info.lastDate + 'T00:00:00Z') : null;
  for (const r of res[0]) {
    const prevAvg = r.prev / monthsAvail;
    const item = { id: r.id, name: r.name || r.id, rubro: r.rubro, zona: r.zona && r.zona !== 'NaN' ? noAccent(r.zona) : '', vendor: vname.get(r.vendor) || r.vendor, last_buy: r.last_buy,
      days_since: lastTs && r.last_buy ? Math.round((lastTs - Date.parse(r.last_buy + 'T00:00:00Z')) / 86400000) : null, monthly: prevAvg, cur: r.cur, months: r.mbought };
    if (r.cur <= 0 && r.prev > 0 && r.mbought >= 1) noBuy.push(item);
    else if (elapsed >= 0.3 && r.cur > 0 && prevAvg > 0 && r.cur < 0.5 * prevAvg * elapsed) { item.expected = prevAvg * elapsed; item.gap = prevAvg - r.cur / elapsed; declining.push(item); }
  }
  noBuy.sort((a, b) => b.monthly - a.monthly); declining.sort((a, b) => b.gap - a.gap);
  const out = {
    ...base, net, meta, falta,
    noBuy: { count: noBuy.length, potential: noBuy.reduce((a, r) => a + r.monthly, 0), rows: noBuy.slice(0, 40) },
    declining: { count: declining.length, gap: declining.reduce((a, r) => a + r.gap, 0), rows: declining.slice(0, 40), early: elapsed < 0.3 },
  };
  if (codes) {
    const mine = new Map(res[4].map((r) => [r.family, r.net])), comp = new Map(res[5].map((r) => [r.family, r.net]));
    const mineT = [...mine.values()].reduce((a, v) => a + v, 0), compT = [...comp.values()].reduce((a, v) => a + v, 0);
    const winMonths = monthsAvail + elapsed;
    const mix = [];
    if (mineT > 0 && compT > 0 && winMonths > 0) for (const [fam, cn] of comp) {
      const cs = cn / compT, ms = (mine.get(fam) || 0) / mineT;
      if (cs >= 0.02 && ms < cs * 0.8) mix.push({ family: fam, mine: ms, company: cs, potential: (cs - ms) * mineT / winMonths });
    }
    out.mix = mix.sort((a, b) => b.potential - a.potential).slice(0, 6);
  }
  return json(out);
}

// ---------- concursos ----------
async function standings(env, c) {
  const vend = await all(env, "SELECT code, name, supervisor_id FROM vendors WHERE kind = 'vendedor' AND active = 1");
  const val = new Map();
  if (c.metric === 'net' || c.metric === 'avance') {
    for (const r of await all(env, 'SELECT vendor_code, SUM(net) n FROM sales_vd WHERE date BETWEEN ? AND ? GROUP BY vendor_code', c.start_date, c.end_date)) val.set(r.vendor_code, r.n);
    if (c.metric === 'avance') {
      const metas = new Map((await all(env, 'SELECT vendor_code, amount FROM metas WHERE period = ?', c.start_date.slice(0, 7))).map((m) => [m.vendor_code, m.amount]));
      for (const v of vend) { const m = metas.get(v.code) || 0; val.set(v.code, m > 0 ? (val.get(v.code) || 0) / m : 0); }
    }
  } else if (c.metric === 'clients') {
    for (const r of await all(env, `SELECT vendor_code, COUNT(*) n FROM (SELECT vendor_code, client_id, SUM(net) s FROM sales_cd WHERE date BETWEEN ? AND ?
                                      GROUP BY vendor_code, client_id HAVING s > 0) GROUP BY vendor_code`, c.start_date, c.end_date)) val.set(r.vendor_code, r.n);
  } else {
    const col = c.metric === 'family' ? 'family' : 'brand';
    for (const r of await all(env, `SELECT vendor_code, SUM(net) n FROM sales_fd WHERE date BETWEEN ? AND ? AND UPPER(${col}) = UPPER(?) GROUP BY vendor_code`, c.start_date, c.end_date, c.filter || '')) val.set(r.vendor_code, r.n);
  }
  const rows = vend.map((v) => ({ code: v.code, name: v.name, supervisor_id: v.supervisor_id, value: val.get(v.code) || 0 }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.pos = i > 0 && rows[i - 1].value === r.value ? rows[i - 1].pos : i + 1; });
  return rows;
}

async function contestsList(env, sess) {
  const eff = sess.eff;
  const list = await all(env, 'SELECT * FROM contests ORDER BY active DESC, end_date DESC');
  const today = todayCL();
  const mgmt = permissions(eff.role).see_all;
  let team = null;
  if (eff.role === 'supervisor') team = new Set((await all(env, 'SELECT code FROM vendors WHERE supervisor_id = ?', eff.id)).map((r) => r.code));
  const out = [];
  for (const c of list) {
    if (!mgmt && !c.active) continue;
    const rows = await standings(env, c);
    const status = today < c.start_date ? 'próximo' : today > c.end_date ? 'finalizado' : 'activo';
    const item = { ...c, status, participants: rows.length };
    if (mgmt) item.rows = rows;
    else if (eff.role === 'supervisor') item.rows = rows.filter((r) => team.has(r.code));
    else {
      const idx = rows.findIndex((r) => r.code === eff.vendor_code);
      if (idx >= 0) {
        const me = rows[idx];
        const above = idx > 0 ? rows.slice(0, idx).reverse().find((r) => r.value > me.value) : null;
        item.me = { pos: me.pos, value: me.value, gap_to_next: above ? above.value - me.value : null };
      }
      if (c.sellers_see_ranking) item.rows = rows.slice(0, 10).map((r) => ({ name: r.name, value: r.value, pos: r.pos, me: r.code === eff.vendor_code }));
    }
    out.push(item);
  }
  return out;
}

// ---------- cargas ----------
async function cargaStart(env, sess, req) {
  need(sess, 'upload');
  const b = await body(req);
  if (!Array.isArray(b.dates) || !b.dates.length || !b.dates.every(isDate)) throw new HttpError(400, 'Fechas inválidas.');
  const sorted = [...b.dates].sort();
  const r = await run(env, `INSERT INTO cargas (filename, uploaded_by, uploaded_at, date_from, date_to, dates_json, rows_src, net_total, last_partial, status)
                            VALUES (?,?,?,?,?,?,?,?,?, 'borrador')`,
    String(b.filename || '').slice(0, 200), sess.real.username, nowISO(), sorted[0], sorted[sorted.length - 1], JSON.stringify(sorted),
    parseInt(b.rows_src, 10) || 0, Number(b.net_total) || 0, b.last_partial ? 1 : 0);
  // limpiar borradores abandonados de más de 1 día
  const old = await all(env, "SELECT id FROM cargas WHERE status = 'borrador' AND uploaded_at < ?", new Date(Date.now() - 86400000).toISOString());
  for (const o of old) await dropStaging(env, o.id, true);
  return json({ id: r.meta.last_row_id });
}
async function dropStaging(env, id, removeRow) {
  const st = ['stg_cd', 'stg_fd', 'stg_cl', 'stg_vd'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE carga_id = ?`).bind(id));
  if (removeRow) st.push(env.DB.prepare("DELETE FROM cargas WHERE id = ? AND status = 'borrador'").bind(id));
  await env.DB.batch(st);
}
async function cargaChunk(env, sess, req, id) {
  need(sess, 'upload');
  const c = await first(env, "SELECT id FROM cargas WHERE id = ? AND status = 'borrador'", id);
  if (!c) throw new HttpError(404, 'La carga no existe o ya fue publicada.');
  const b = await body(req);
  const st = [];
  const J = (a) => JSON.stringify(a);
  if (Array.isArray(b.cd) && b.cd.length) st.push(env.DB.prepare(
    `INSERT INTO stg_cd (carga_id,date,vendor_code,client_id,net,ncv,docs,lines)
     SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]'), json_extract(value,'$[5]'), json_extract(value,'$[6]') FROM json_each(?2)`).bind(id, J(b.cd)));
  if (Array.isArray(b.fd) && b.fd.length) st.push(env.DB.prepare(
    `INSERT INTO stg_fd (carga_id,date,vendor_code,family,brand,net)
     SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]') FROM json_each(?2)`).bind(id, J(b.fd)));
  if (Array.isArray(b.clients) && b.clients.length) st.push(env.DB.prepare(
    `INSERT INTO stg_cl (carga_id,id,name,rubro,zona)
     SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?2)`).bind(id, J(b.clients)));
  if (Array.isArray(b.vendors) && b.vendors.length) st.push(env.DB.prepare(
    `INSERT INTO stg_vd (carga_id,code,name)
     SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?2)`).bind(id, J(b.vendors)));
  if (st.length) await env.DB.batch(st);
  return json({ ok: true });
}
async function cargaPublish(env, sess, id) {
  need(sess, 'upload');
  const c = await first(env, "SELECT * FROM cargas WHERE id = ? AND status = 'borrador'", id);
  if (!c) throw new HttpError(404, 'La carga no existe o ya fue publicada.');
  const chk = await first(env, 'SELECT COUNT(*) n, COALESCE(SUM(net),0) s FROM stg_cd WHERE carga_id = ?', id);
  if (!chk.n) throw new HttpError(400, 'La carga no tiene datos.');
  if (Math.abs(chk.s - c.net_total) > 1) {
    throw new HttpError(409, `Los datos recibidos (${Math.round(chk.s)}) no coinciden con el total del archivo (${Math.round(c.net_total)}). Vuelve a cargar el archivo.`);
  }
  const dates = (await all(env, 'SELECT DISTINCT date FROM stg_cd WHERE carga_id = ? ORDER BY date', id)).map((r) => r.date);
  const dj = JSON.stringify(dates);
  const prevCt = await closedThrough(env);
  // El "último día cerrado" solo avanza: cargar meses anteriores (historial) no lo mueve.
  const lastD = dates[dates.length - 1];
  let ct = null;
  if (!prevCt || lastD >= prevCt) ct = c.last_partial ? (dates.length > 1 ? dates[dates.length - 2] : null) : lastD;
  const D = (sql, ...p) => env.DB.prepare(sql).bind(...p);
  const st = [
    D('DELETE FROM sales_cd WHERE date IN (SELECT value FROM json_each(?))', dj),
    D('DELETE FROM sales_fd WHERE date IN (SELECT value FROM json_each(?))', dj),
    D('DELETE FROM sales_vd WHERE date IN (SELECT value FROM json_each(?))', dj),
    D('DELETE FROM sales_web WHERE date IN (SELECT value FROM json_each(?))', dj),
    ...remapStmts(env, 'stg', id),
    D("DELETE FROM client_month WHERE period IN (SELECT DISTINCT substr(value,1,7) FROM json_each(?))", dj),
    D("DELETE FROM client_month_done WHERE period IN (SELECT DISTINCT substr(value,1,7) FROM json_each(?))", dj),
    D(`INSERT INTO sales_cd (date,vendor_code,client_id,net,ncv,docs,lines)
       SELECT date,vendor_code,client_id,SUM(net),SUM(ncv),SUM(docs),SUM(lines) FROM stg_cd WHERE carga_id = ? GROUP BY date,vendor_code,client_id`, id),
    D(`INSERT INTO sales_fd (date,vendor_code,family,brand,net)
       SELECT date,vendor_code,COALESCE(family,''),COALESCE(brand,''),SUM(net) FROM stg_fd WHERE carga_id = ? GROUP BY date,vendor_code,family,brand`, id),
    D(`INSERT INTO sales_vd (date,vendor_code,net,ncv,docs,lines)
       SELECT date,vendor_code,SUM(net),SUM(ncv),SUM(docs),SUM(lines) FROM stg_cd WHERE carga_id = ? GROUP BY date,vendor_code`, id),
    D(`INSERT INTO clients (id,name,rubro,zona) SELECT id,name,rubro,zona FROM stg_cl WHERE carga_id = ? AND true
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, rubro = excluded.rubro, zona = excluded.zona`, id),
    D(`INSERT INTO vendors (code,name,kind) SELECT code,name,CASE WHEN code GLOB '[0-9][0-9][0-9]' AND code <> '900' THEN 'vendedor' ELSE 'canal' END FROM stg_vd WHERE carga_id = ? AND true
       ON CONFLICT(code) DO UPDATE SET name = CASE WHEN vendors.zone IS NOT NULL THEN vendors.name ELSE excluded.name END`, id),
    D("UPDATE cargas SET status = 'publicada', dates_json = ?, date_from = ?, date_to = ? WHERE id = ?", dj, dates[0], dates[dates.length - 1], id),
  ];
  if (ct) st.push(D("INSERT INTO settings (key,value) VALUES ('closed_through',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", ct));
  for (const t of ['stg_cd', 'stg_fd', 'stg_cl', 'stg_vd']) st.push(D(`DELETE FROM ${t} WHERE carga_id = ?`, id));
  await env.DB.batch(st);
  await audit(env, sess.real, 'carga_publicada', `#${id} ${c.filename} · ${dates[0]} a ${dates[dates.length - 1]} · $${Math.round(chk.s)}`);
  return json({ ok: true, dates, closed_through: ct });
}

// ---------- usuarios ----------
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
function cleanUser(u) { return { id: u.id, username: u.username, name: u.name, role: u.role, vendor_code: u.vendor_code, active: !!u.active, last_login: u.last_login }; }

async function createUser(env, sess, b) {
  const username = String(b.username || '').trim().toLowerCase();
  const name = String(b.name || '').trim().slice(0, 80);
  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Usuario inválido (3 a 30 caracteres: letras minúsculas, números . _ -).');
  if (!name) throw new HttpError(400, 'Falta el nombre.');
  if (!ROLES.includes(b.role)) throw new HttpError(400, 'Rol inválido.');
  if (b.role === 'dev' && sess.real.role !== 'dev') throw new HttpError(403, 'Solo un desarrollador puede crear otro desarrollador.');
  if (b.role === 'vendedor' && !b.vendor_code) throw new HttpError(400, 'Un vendedor debe estar asociado a un código de vendedor.');
  if (await first(env, 'SELECT 1 x FROM users WHERE username = ?', username)) throw new HttpError(409, 'Ese usuario ya existe.');
  const password = b.password ? String(b.password) : randomPassword();
  if (password.length < 6) throw new HttpError(400, 'La contraseña debe tener al menos 6 caracteres.');
  const { salt, hash } = await hashPassword(env, password);
  const r = await run(env, 'INSERT INTO users (username,name,role,vendor_code,pass_hash,salt,active,created_at) VALUES (?,?,?,?,?,?,1,?)',
    username, name, b.role, b.role === 'vendedor' ? String(b.vendor_code) : null, hash, salt, nowISO());
  return { id: r.meta.last_row_id, username, name, role: b.role, password };
}


// ---------- maestra de clientes y reasignación de canales ----------
// Una venta registrada con un código que NO es de vendedor de terreno (WEB, OFI, ADM, A02, 900…)
// se atribuye al vendedor dueño del cliente según la maestra. La venta web se anota aparte (sales_web).
const isReal = (v) => `(${v} GLOB '[0-9][0-9][0-9]' AND ${v} <> '900')`;
const ownerOf = (v, cm) => `(CASE WHEN ${v} = 'WEB' AND ${cm}.web_vendor GLOB '[0-9][0-9][0-9]' AND ${cm}.web_vendor <> '900' THEN ${cm}.web_vendor ELSE ${cm}.vendor_code END)`;
function remapStmts(env, mode, id) {
  const D = (sql, ...p) => env.DB.prepare(sql).bind(...p);
  const own = ownerOf('s.vendor_code', 'cm');
  return [
    D(`INSERT INTO sales_web (date,vendor_code,net)
       SELECT date, ow, SUM(net) FROM (SELECT s.date date, ${own} ow, s.net net FROM stg_cd s JOIN client_master cm ON cm.client_id = s.client_id
                                       WHERE s.carga_id = ? AND s.vendor_code = 'WEB') WHERE ${isReal('ow')} GROUP BY date, ow`, id),
    D(`UPDATE stg_cd SET vendor_code = (SELECT ${ownerOf('stg_cd.vendor_code', 'cm')} FROM client_master cm WHERE cm.client_id = stg_cd.client_id)
       WHERE carga_id = ? AND NOT ${isReal('vendor_code')}
         AND EXISTS (SELECT 1 FROM client_master cm WHERE cm.client_id = stg_cd.client_id AND ${isReal(ownerOf('stg_cd.vendor_code', 'cm'))})`, id),
  ];
}
async function remapPeriod(env, period) {
  const b = monthBounds(period);
  const D = (sql, ...p) => env.DB.prepare(sql).bind(...p);
  const own = ownerOf('s.vendor_code', 'cm');
  const mv = await first(env, `SELECT COUNT(*) n, COALESCE(SUM(s.net),0) net FROM sales_cd s JOIN client_master cm ON cm.client_id = s.client_id
                               WHERE s.date BETWEEN ? AND ? AND NOT ${isReal('s.vendor_code')} AND ${isReal(own)}`, b.from, b.to);
  if (!mv.n) return { moved: 0, net: 0 };
  await env.DB.batch([
    D('DELETE FROM stg_cd WHERE carga_id = -1'),
    D(`INSERT INTO sales_web (date,vendor_code,net)
       SELECT date, ow, SUM(net) FROM (SELECT s.date date, ${own} ow, s.net net FROM sales_cd s JOIN client_master cm ON cm.client_id = s.client_id
                                       WHERE s.date BETWEEN ? AND ? AND s.vendor_code = 'WEB') WHERE ${isReal('ow')} GROUP BY date, ow
       ON CONFLICT(date, vendor_code) DO UPDATE SET net = net + excluded.net`, b.from, b.to),
    D(`INSERT INTO stg_cd (carga_id,date,vendor_code,client_id,net,ncv,docs,lines)
       SELECT -1, s.date, ${own}, s.client_id, s.net, s.ncv, s.docs, s.lines FROM sales_cd s JOIN client_master cm ON cm.client_id = s.client_id
       WHERE s.date BETWEEN ? AND ? AND NOT ${isReal('s.vendor_code')} AND ${isReal(own)}`, b.from, b.to),
    D(`DELETE FROM sales_cd WHERE date BETWEEN ? AND ? AND NOT ${isReal('vendor_code')}
       AND EXISTS (SELECT 1 FROM client_master cm WHERE cm.client_id = sales_cd.client_id AND ${isReal(ownerOf('sales_cd.vendor_code', 'cm'))})`, b.from, b.to),
    D(`INSERT INTO sales_cd (date,vendor_code,client_id,net,ncv,docs,lines)
       SELECT date,vendor_code,client_id,SUM(net),SUM(ncv),SUM(docs),SUM(lines) FROM stg_cd WHERE carga_id = -1 GROUP BY date,vendor_code,client_id
       ON CONFLICT(date, vendor_code, client_id) DO UPDATE SET net = net + excluded.net, ncv = ncv + excluded.ncv, docs = docs + excluded.docs, lines = lines + excluded.lines`),
    D('DELETE FROM sales_vd WHERE date BETWEEN ? AND ?', b.from, b.to),
    D(`INSERT INTO sales_vd (date,vendor_code,net,ncv,docs,lines)
       SELECT date,vendor_code,SUM(net),SUM(ncv),SUM(docs),SUM(lines) FROM sales_cd WHERE date BETWEEN ? AND ? GROUP BY date,vendor_code`, b.from, b.to),
    D('DELETE FROM client_month WHERE period = ?', period),
    D('DELETE FROM client_month_done WHERE period = ?', period),
    D('DELETE FROM stg_cd WHERE carga_id = -1'),
  ]);
  return { moved: mv.n, net: mv.net };
}

const stripAcc = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
function userFromEmail(email, fallback) {
  let u = String(email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
  return USERNAME_RE.test(u) ? u : fallback;
}
async function importTeam(env, sess, b) {
  if (!Array.isArray(b.rows) || !b.rows.length) throw new HttpError(400, 'El archivo no trae filas.');
  const created = [], notes = [];
  const sups = new Map(); // nombre normalizado → id de usuario
  for (const u of await all(env, "SELECT id, name FROM users WHERE role = 'supervisor'")) sups.set(stripAcc(u.name), u.id);
  const ensureUser = async (name, email, role, vendor_code, fallbackUser) => {
    if (!b.create_users) return null;
    let username = userFromEmail(email, fallbackUser), n = 1;
    while (await first(env, 'SELECT 1 x FROM users WHERE username = ?', username)) { n++; username = (userFromEmail(email, fallbackUser)).slice(0, 27) + n; if (n > 9) return null; }
    const u = await createUser(env, sess, { username, name, role, vendor_code });
    created.push({ name, username: u.username, password: u.password, role });
    return u.id;
  };
  let nv = 0;
  for (const r of b.rows) {
    const code = String(r.code || '').trim(), name = String(r.name || '').trim().slice(0, 80);
    if (!code || !name) continue;
    if (/^\d{3}$/.test(code)) {
      const active = /^(activo|si|sí|1)$/i.test(String(r.estado || 'Activo').trim()) ? 1 : 0;
      let supId = null;
      const sn = String(r.sup_name || '').trim();
      if (sn) {
        const key = stripAcc(sn);
        if (!sups.has(key)) { const id = await ensureUser(sn, r.sup_email, 'supervisor', null, 'sup' + key.toLowerCase().replace(/[^a-z]/g, '').slice(0, 20)); if (id) sups.set(key, id); }
        supId = sups.get(key) || null;
        if (!supId) notes.push(`Falta el usuario del supervisor ${sn}: créalo en «Usuarios» y vuelve a importar.`);
      }
      await run(env, `INSERT INTO vendors (code,name,kind,supervisor_id,active,zone,email) VALUES (?,?,'vendedor',?,?,?,?)
                      ON CONFLICT(code) DO UPDATE SET name = excluded.name, kind = 'vendedor', supervisor_id = COALESCE(excluded.supervisor_id, vendors.supervisor_id),
                                                      active = excluded.active, zone = excluded.zone, email = excluded.email`,
        code, name, supId, active, String(r.zone || '').trim().toUpperCase().slice(0, 20) || null, String(r.email || '').trim().slice(0, 80) || null);
      nv++;
      if (active && b.create_users && !(await first(env, "SELECT 1 x FROM users WHERE vendor_code = ? AND role = 'vendedor'", code))) {
        await ensureUser(name, r.usuario || r.email, 'vendedor', code, 'v' + code);
      }
    } else if (/jefe|gerencia/i.test(code)) {
      if (b.create_users && !(await first(env, 'SELECT 1 x FROM users WHERE name = ? COLLATE NOCASE', name))) await ensureUser(name, r.usuario || r.email, 'jefe', null, 'jefe' + stripAcc(name).toLowerCase().replace(/[^a-z]/g, '').slice(0, 15));
    }
  }
  await audit(env, sess.real, 'equipo_importado', `${nv} vendedores · ${created.length} usuarios nuevos`);
  return { vendors: nv, created, notes: [...new Set(notes)] };
}

// ---------- esquema: las tablas se crean solas la primera vez ----------
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const t = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sales_web'").first();
      if (!t) {
        // columnas nuevas en bases ya existentes (se consulta antes, para no depender de errores)
        const cols = (await env.DB.prepare('PRAGMA table_info(vendors)').all()).results.map((c) => c.name);
        if (cols.length) for (const col of ['zone', 'email']) if (!cols.includes(col)) await env.DB.prepare(`ALTER TABLE vendors ADD COLUMN ${col} TEXT`).run();
        // una por una: si otra solicitud simultánea ya creó algo, no se cae
        let last = null;
        for (const st of SCHEMA) { try { await env.DB.prepare(st).run(); } catch (e) { last = e; console.error('schema:', e && e.message, st.slice(0, 80)); } }
        const ok = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sales_web'").first();
        if (!ok) throw last || new Error('No se pudo crear el esquema');
      }
    })().catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

// ---------- enrutador ----------
async function handle(req, env) {
  await ensureSchema(env);
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  let m;

  if (path === '/api/health') return json({ ok: true });

  // --- marca de la empresa (pública: se muestra en el login) ---
  if (path === '/api/branding' && method === 'GET') return json(await getBranding(env));

  // --- instalación inicial ---
  if (path === '/api/setup-status' && method === 'GET') {
    const n = await first(env, 'SELECT COUNT(*) n FROM users');
    return json({ needsSetup: n.n === 0 && !!env.SETUP_KEY });
  }
  if (path === '/api/setup' && method === 'POST') {
    const n = await first(env, 'SELECT COUNT(*) n FROM users');
    if (n.n > 0 || !env.SETUP_KEY) throw new HttpError(403, 'La instalación inicial ya fue realizada.');
    const b = await body(req);
    if (!timingSafeEqual(String(b.setup_key || ''), String(env.SETUP_KEY))) throw new HttpError(403, 'Clave de instalación incorrecta.');
    const u = await createUser(env, { real: { role: 'dev' } }, { username: b.username, name: b.name, role: 'dev', password: b.password });
    await audit(env, { id: u.id, username: u.username }, 'instalacion', 'Se creó el primer usuario desarrollador');
    return json({ ok: true });
  }

  // --- login ---
  if (path === '/api/login' && method === 'POST') {
    const b = await body(req);
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    const att = await first(env, 'SELECT fails, locked_until FROM login_attempts WHERE username = ?', username);
    if (att && att.locked_until > Date.now()) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.');
    const u = await first(env, 'SELECT * FROM users WHERE username = ?', username);
    let ok = false;
    if (u && u.active) ok = await verifyPassword(password, u.salt, u.pass_hash);
    else await pbkdf2(password, '00'.repeat(16), DEFAULT_ITER); // igualar tiempos
    if (!ok) {
      const fails = (att ? att.fails : 0) + 1;
      await run(env, `INSERT INTO login_attempts (username,fails,locked_until) VALUES (?,?,?)
                      ON CONFLICT(username) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until`,
        username, fails >= 5 ? 0 : fails, fails >= 5 ? Date.now() + 10 * 60000 : 0);
      await audit(env, null, 'login_fallido', username);
      throw new HttpError(401, 'Usuario o contraseña incorrectos.');
    }
    await run(env, 'DELETE FROM login_attempts WHERE username = ?', username);
    const token = b64u(crypto.getRandomValues(new Uint8Array(32)));
    await run(env, 'DELETE FROM sessions WHERE expires_at < ?', Date.now());
    await run(env, 'INSERT INTO sessions (token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)',
      await sha256(token), u.id, nowISO(), Date.now() + SESSION_DAYS * 86400000);
    await run(env, 'UPDATE users SET last_login = ? WHERE id = ?', nowISO(), u.id);
    await audit(env, u, 'login', null);
    return json({ ok: true }, 200, { 'set-cookie': cookie('sid', token, req, SESSION_DAYS * 86400) });
  }

  const sess = await getSession(env, req);

  if (path === '/api/logout' && method === 'POST') {
    if (sess) await run(env, 'DELETE FROM sessions WHERE token_hash = ?', sess.th);
    return json({ ok: true }, 200, { 'set-cookie': cookie('sid', '', req, 0) });
  }
  if (!sess) throw new HttpError(401, 'Debes iniciar sesión.');
  const { real, eff } = sess;

  if (path === '/api/me' && method === 'GET') {
    return json({
      user: { id: eff.id, name: eff.name, username: eff.username, role: eff.role, role_label: ROLE_LABEL[eff.role], vendor_code: eff.vendor_code },
      real: { id: real.id, name: real.name, role: real.role },
      viewing_as: sess.viewing, can: permissions(eff.role),
    });
  }
  if (path === '/api/password' && method === 'POST') {
    if (sess.viewing) throw new HttpError(403, 'No puedes cambiar contraseñas mientras ves como otro usuario.');
    const b = await body(req);
    const u = await first(env, 'SELECT * FROM users WHERE id = ?', real.id);
    if (!(await verifyPassword(String(b.current || ''), u.salt, u.pass_hash))) throw new HttpError(400, 'La contraseña actual no es correcta.');
    const np = String(b.next || '');
    if (np.length < 6) throw new HttpError(400, 'La nueva contraseña debe tener al menos 6 caracteres.');
    const { salt, hash } = await hashPassword(env, np);
    await run(env, 'UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?', hash, salt, real.id);
    await run(env, 'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', real.id, sess.th);
    await audit(env, real, 'cambio_password', null);
    return json({ ok: true });
  }
  if (path === '/api/view-as' && method === 'POST') {
    need({ eff: real }, 'view_as');
    const b = await body(req);
    if (b.user_id) {
      const t = await first(env, 'SELECT id, role, active, username FROM users WHERE id = ?', b.user_id);
      if (!t || !t.active) throw new HttpError(404, 'Usuario no encontrado.');
      if (real.role === 'admin' && t.role === 'dev') throw new HttpError(403, 'No permitido.');
      await audit(env, real, 'ver_como', t.username);
    }
    await run(env, 'UPDATE sessions SET view_as = ? WHERE token_hash = ?', b.user_id || null, sess.th);
    return json({ ok: true });
  }

  // --- paneles ---
  if (path === '/api/dashboard' && method === 'GET') return dashboard(env, sess, url);
  if (path === '/api/contests' && method === 'GET') return json({ contests: await contestsList(env, sess) });
  if (path === '/api/history' && method === 'GET') return history(env, sess, url);
  if (path === '/api/yoy' && method === 'GET') return yoy(env, sess, url);
  if (path === '/api/opportunities' && method === 'GET') return opportunities(env, sess, url);

  // --- concursos (edición) ---
  if (path === '/api/contests' && method === 'POST') {
    need(sess, 'contests_edit');
    const c = await readContest(await body(req));
    const r = await run(env, `INSERT INTO contests (name,description,metric,filter,start_date,end_date,target,prize,sellers_see_ranking,active) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      c.name, c.description, c.metric, c.filter, c.start_date, c.end_date, c.target, c.prize, c.sellers_see_ranking, c.active);
    await audit(env, real, 'concurso_creado', c.name);
    return json({ id: r.meta.last_row_id });
  }
  if ((m = path.match(/^\/api\/contests\/(\d+)$/))) {
    need(sess, 'contests_edit');
    const id = +m[1];
    if (method === 'PUT') {
      const c = await readContest(await body(req));
      await run(env, `UPDATE contests SET name=?,description=?,metric=?,filter=?,start_date=?,end_date=?,target=?,prize=?,sellers_see_ranking=?,active=? WHERE id=?`,
        c.name, c.description, c.metric, c.filter, c.start_date, c.end_date, c.target, c.prize, c.sellers_see_ranking, c.active, id);
      await audit(env, real, 'concurso_editado', `#${id} ${c.name}`);
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await run(env, 'DELETE FROM contests WHERE id = ?', id);
      await audit(env, real, 'concurso_eliminado', `#${id}`);
      return json({ ok: true });
    }
  }

  // --- metas ---
  if (path === '/api/metas' && method === 'GET') {
    need(sess, 'metas');
    const period = url.searchParams.get('period');
    if (!isPeriod(period)) throw new HttpError(400, 'Período inválido.');
    const vend = await all(env, `SELECT v.code, v.name, v.kind, COALESCE(m.amount,0) amount,
        (SELECT COALESCE(SUM(net),0) FROM sales_vd s WHERE s.vendor_code = v.code AND s.date BETWEEN ? AND ?) net
        FROM vendors v LEFT JOIN metas m ON m.vendor_code = v.code AND m.period = ? WHERE v.active = 1 ORDER BY v.kind, v.code`,
      monthBounds(period).from, monthBounds(period).to, period);
    const prev = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7) - 2, 1));
    const pp = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
    const pb = monthBounds(pp);
    const prevNet = new Map((await all(env, 'SELECT vendor_code, SUM(net) n FROM sales_vd WHERE date BETWEEN ? AND ? GROUP BY vendor_code', pb.from, pb.to)).map((r) => [r.vendor_code, r.n]));
    return json({ period, prev_period: pp, vendors: vend.map((v) => ({ ...v, prev_net: prevNet.get(v.code) || 0 })) });
  }
  if (path === '/api/metas' && method === 'PUT') {
    need(sess, 'metas');
    const b = await body(req);
    if (!isPeriod(b.period) || !Array.isArray(b.items)) throw new HttpError(400, 'Datos inválidos.');
    const st = [];
    for (const it of b.items) {
      const amt = Math.max(0, Math.round(Number(it.amount) || 0));
      if (!it.vendor_code) continue;
      st.push(env.DB.prepare(amt > 0 ? `INSERT INTO metas (period,vendor_code,amount) VALUES (?,?,?) ON CONFLICT(period,vendor_code) DO UPDATE SET amount = excluded.amount`
        : 'DELETE FROM metas WHERE period = ? AND vendor_code = ? AND ? = 0').bind(b.period, String(it.vendor_code), amt));
    }
    if (st.length) await env.DB.batch(st);
    await audit(env, real, 'metas_actualizadas', `${b.period} · ${st.length} filas`);
    return json({ ok: true });
  }

  // --- calendario ---
  if (path === '/api/calendar' && method === 'GET') {
    need(sess, 'calendar');
    const period = url.searchParams.get('period');
    if (!isPeriod(period)) throw new HttpError(400, 'Período inválido.');
    return json({ days: await calendarFor(env, period), closed_through: await closedThrough(env) });
  }
  if (path === '/api/calendar' && method === 'PUT') {
    need(sess, 'calendar');
    const b = await body(req);
    if (!isDate(b.date)) throw new HttpError(400, 'Fecha inválida.');
    if (b.weight === null) await run(env, 'DELETE FROM calendar WHERE date = ?', b.date);
    else {
      const w = Number(b.weight);
      if (!(w >= 0 && w <= 1)) throw new HttpError(400, 'El peso debe estar entre 0 y 1.');
      await run(env, `INSERT INTO calendar (date,weight,note) VALUES (?,?,?) ON CONFLICT(date) DO UPDATE SET weight = excluded.weight, note = excluded.note`, b.date, w, b.note ? String(b.note).slice(0, 80) : null);
    }
    await audit(env, real, 'calendario', `${b.date} → ${b.weight}`);
    return json({ ok: true });
  }
  if (path === '/api/loaded-days' && method === 'GET') {
    need(sess, 'upload');
    let period = url.searchParams.get('period');
    if (!isPeriod(period)) period = todayCL().slice(0, 7);
    const pi = await periodInfo(env, period);
    const rows = await all(env, 'SELECT date, SUM(lines) lines, SUM(net) net FROM sales_vd WHERE date BETWEEN ? AND ? GROUP BY date', pi.b.from, pi.b.to);
    const m = new Map(rows.map((r) => [r.date, r]));
    return json({ period, today: todayCL(), closedDate: pi.closedDate, days: pi.days.map((d) => ({ date: d.date, w: d.w, lines: m.has(d.date) ? m.get(d.date).lines : null, net: m.has(d.date) ? m.get(d.date).net : null })) });
  }
  if (path === '/api/branding' && method === 'PUT') {
    need(sess, 'team_edit');
    const b = await body(req);
    const lim = { company: 80, rut: 20, address: 160, title: 60 };
    for (const k of Object.keys(lim)) {
      const v = String(b[k] == null ? '' : b[k]).trim().slice(0, lim[k]);
      await run(env, "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", 'brand_' + k, v);
    }
    await audit(env, real, 'marca', 'Datos de la empresa actualizados');
    return json(await getBranding(env));
  }
  if (path === '/api/closed-through' && method === 'PUT') {
    need(sess, 'calendar');
    const b = await body(req);
    if (!isDate(b.date)) throw new HttpError(400, 'Fecha inválida.');
    await run(env, "INSERT INTO settings (key,value) VALUES ('closed_through',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", b.date);
    await audit(env, real, 'dia_cerrado', b.date);
    return json({ ok: true });
  }


  // --- maestra de clientes ---
  if (path === '/api/master' && method === 'GET') {
    need(sess, 'upload');
    const tot = await first(env, 'SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN blocked = 0 THEN 1 ELSE 0 END),0) act FROM client_master');
    const by = await all(env, `SELECT cm.vendor_code code, v.name, v.kind, COUNT(*) total, SUM(CASE WHEN cm.blocked = 0 THEN 1 ELSE 0 END) activos
                               FROM client_master cm LEFT JOIN vendors v ON v.code = cm.vendor_code GROUP BY cm.vendor_code ORDER BY (cm.vendor_code GLOB '[0-9][0-9][0-9]' AND cm.vendor_code <> '900') DESC, cm.vendor_code`);
    const at = await first(env, "SELECT value FROM settings WHERE key = 'master_at'");
    return json({ total: tot.n, activos: tot.act, updated_at: at ? at.value : null, vendors: by });
  }
  if (path === '/api/master' && method === 'POST') {
    need(sess, 'upload');
    const b = await body(req);
    if (!Array.isArray(b.rows)) throw new HttpError(400, 'Datos inválidos.');
    const st = [];
    if (b.reset) st.push(env.DB.prepare('DELETE FROM client_master'));
    if (b.rows.length) st.push(env.DB.prepare(
      `INSERT INTO client_master (client_id,name,giro,vendor_code,web_vendor,blocked)
       SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]'), json_extract(value,'$[5]') FROM json_each(?) WHERE true
       ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, giro = excluded.giro, vendor_code = excluded.vendor_code, web_vendor = excluded.web_vendor, blocked = excluded.blocked`).bind(JSON.stringify(b.rows)));
    if (b.done) {
      st.push(env.DB.prepare("INSERT INTO settings (key,value) VALUES ('master_at',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(nowISO()));
      st.push(env.DB.prepare("UPDATE vendors SET kind = 'canal' WHERE code = '900'"));
    }
    if (st.length) await env.DB.batch(st);
    if (b.done) await audit(env, real, 'maestra_clientes', `${b.total || ''} clientes`);
    return json({ ok: true });
  }
  if (path === '/api/master/remap' && method === 'POST') {
    need(sess, 'upload');
    const b = await body(req);
    if (!isPeriod(b.period)) throw new HttpError(400, 'Período inválido.');
    const r = await remapPeriod(env, b.period);
    if (r.moved) await audit(env, real, 'ventas_reasignadas', `${b.period} · ${r.moved} registros · $${Math.round(r.net)}`);
    return json(r);
  }
  if (path === '/api/team/import' && method === 'POST') {
    need(sess, 'team_edit');
    return json(await importTeam(env, sess, await body(req)));
  }

  // --- equipo ---
  if (path === '/api/team' && method === 'GET') {
    need(sess, 'team_view');
    const vendors = await all(env, `SELECT v.code, v.name, v.kind, v.supervisor_id, v.active, v.zone, v.email, u.id user_id, u.username
                                    FROM vendors v LEFT JOIN users u ON u.vendor_code = v.code AND u.role = 'vendedor' ORDER BY v.kind, v.code`);
    const users = (await all(env, 'SELECT id, username, name, role, vendor_code, active, last_login FROM users ORDER BY role, name')).map(cleanUser);
    return json({ vendors, users });
  }
  if ((m = path.match(/^\/api\/vendors\/([^/]+)$/)) && method === 'PUT') {
    need(sess, 'team_edit');
    const code = decodeURIComponent(m[1]);
    const b = await body(req);
    const v = await first(env, 'SELECT code FROM vendors WHERE code = ?', code);
    if (!v) throw new HttpError(404, 'Vendedor no encontrado.');
    let sup = b.supervisor_id ? parseInt(b.supervisor_id, 10) : null;
    if (sup && !(await first(env, "SELECT 1 x FROM users WHERE id = ? AND role = 'supervisor'", sup))) throw new HttpError(400, 'Ese usuario no es supervisor.');
    if (!['vendedor', 'canal'].includes(b.kind)) throw new HttpError(400, 'Tipo inválido.');
    await run(env, 'UPDATE vendors SET kind = ?, supervisor_id = ?, active = ? WHERE code = ?', b.kind, sup, b.active ? 1 : 0, code);
    await audit(env, real, 'vendedor_editado', `${code} kind=${b.kind} sup=${sup} activo=${b.active ? 1 : 0}`);
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/supervisors\/(\d+)\/vendors$/)) && method === 'PUT') {
    need(sess, 'team_edit');
    const sid = +m[1];
    if (!(await first(env, "SELECT 1 x FROM users WHERE id = ? AND role = 'supervisor'", sid))) throw new HttpError(404, 'Supervisor no encontrado.');
    const b = await body(req);
    if (!Array.isArray(b.codes)) throw new HttpError(400, 'Datos inválidos.');
    const cj = JSON.stringify(b.codes.map(String));
    await env.DB.batch([
      env.DB.prepare('UPDATE vendors SET supervisor_id = NULL WHERE supervisor_id = ?').bind(sid),
      env.DB.prepare("UPDATE vendors SET supervisor_id = ? WHERE kind = 'vendedor' AND code IN (SELECT value FROM json_each(?))").bind(sid, cj),
    ]);
    await audit(env, real, 'supervisor_equipo', `#${sid}: ${b.codes.length} vendedores`);
    return json({ ok: true });
  }
  if (path === '/api/users' && method === 'POST') {
    need(sess, 'team_edit');
    const u = await createUser(env, sess, await body(req));
    await audit(env, real, 'usuario_creado', `${u.username} (${u.role})`);
    return json(u);
  }
  if (path === '/api/users/bulk-vendors' && method === 'POST') {
    need(sess, 'team_edit');
    const pending = await all(env, `SELECT v.code, v.name FROM vendors v WHERE v.kind = 'vendedor' AND v.active = 1
                                    AND NOT EXISTS (SELECT 1 FROM users u WHERE u.vendor_code = v.code AND u.role = 'vendedor')`);
    const created = [];
    for (const v of pending) {
      let username = 'v' + v.code.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!USERNAME_RE.test(username)) continue;
      if (await first(env, 'SELECT 1 x FROM users WHERE username = ?', username)) continue;
      created.push(await createUser(env, sess, { username, name: v.name, role: 'vendedor', vendor_code: v.code }));
    }
    await audit(env, real, 'usuarios_masivo', `${created.length} vendedores`);
    return json({ created });
  }
  if ((m = path.match(/^\/api\/users\/(\d+)$/)) && method === 'PUT') {
    need(sess, 'team_edit');
    const id = +m[1];
    const t = await first(env, 'SELECT * FROM users WHERE id = ?', id);
    if (!t) throw new HttpError(404, 'Usuario no encontrado.');
    if (t.role === 'dev' && real.role !== 'dev') throw new HttpError(403, 'Solo un desarrollador puede modificar a otro desarrollador.');
    const b = await body(req);
    const role = b.role || t.role;
    if (!ROLES.includes(role)) throw new HttpError(400, 'Rol inválido.');
    if (role === 'dev' && real.role !== 'dev') throw new HttpError(403, 'No permitido.');
    if (id === real.id && (b.active === false || role !== t.role)) throw new HttpError(400, 'No puedes desactivarte ni cambiar tu propio rol.');
    await run(env, 'UPDATE users SET name = ?, role = ?, vendor_code = ?, active = ? WHERE id = ?',
      String(b.name || t.name).slice(0, 80), role, role === 'vendedor' ? (b.vendor_code || t.vendor_code) : null, b.active === false ? 0 : 1, id);
    if (b.active === false) await run(env, 'DELETE FROM sessions WHERE user_id = ?', id);
    await audit(env, real, 'usuario_editado', `${t.username} rol=${role} activo=${b.active === false ? 0 : 1}`);
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/users\/(\d+)\/reset$/)) && method === 'POST') {
    need(sess, 'team_edit');
    const t = await first(env, 'SELECT * FROM users WHERE id = ?', +m[1]);
    if (!t) throw new HttpError(404, 'Usuario no encontrado.');
    if (t.role === 'dev' && real.role !== 'dev') throw new HttpError(403, 'No permitido.');
    const password = randomPassword();
    const { salt, hash } = await hashPassword(env, password);
    await run(env, 'UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?', hash, salt, t.id);
    await run(env, 'DELETE FROM sessions WHERE user_id = ?', t.id);
    await run(env, 'DELETE FROM login_attempts WHERE username = ?', t.username);
    await audit(env, real, 'password_reiniciada', t.username);
    return json({ username: t.username, password });
  }

  // --- cargas ---
  if (path === '/api/cargas' && method === 'GET') {
    need(sess, 'upload');
    return json({ cargas: await all(env, "SELECT id, filename, uploaded_by, uploaded_at, date_from, date_to, rows_src, net_total, status FROM cargas WHERE status = 'publicada' ORDER BY id DESC LIMIT 100") });
  }
  if (path === '/api/cargas' && method === 'POST') return cargaStart(env, sess, req);
  if ((m = path.match(/^\/api\/cargas\/(\d+)\/chunk$/)) && method === 'POST') return cargaChunk(env, sess, req, +m[1]);
  if ((m = path.match(/^\/api\/cargas\/(\d+)\/publish$/)) && method === 'POST') return cargaPublish(env, sess, +m[1]);
  if ((m = path.match(/^\/api\/cargas\/(\d+)$/)) && method === 'DELETE') {
    need(sess, 'upload');
    await dropStaging(env, +m[1], true);
    return json({ ok: true });
  }

  // --- auditoría y sistema ---
  if (path === '/api/audit' && method === 'GET') {
    need(sess, 'audit');
    return json({ rows: await all(env, 'SELECT id, at, username, action, detail FROM audit ORDER BY id DESC LIMIT 300') });
  }
  if (path === '/api/system' && method === 'GET') {
    need(sess, 'system');
    const c = async (t) => (await first(env, `SELECT COUNT(*) n FROM ${t}`)).n;
    const range = await first(env, 'SELECT MIN(date) a, MAX(date) b FROM sales_vd');
    const lowDays = await all(env, `SELECT date, SUM(lines) lines, SUM(net) net FROM sales_vd GROUP BY date ORDER BY date`);
    const unassigned = await all(env, "SELECT code, name FROM vendors WHERE kind = 'vendedor' AND active = 1 AND supervisor_id IS NULL");
    const noUser = await all(env, "SELECT code, name FROM vendors v WHERE kind = 'vendedor' AND active = 1 AND NOT EXISTS (SELECT 1 FROM users u WHERE u.vendor_code = v.code AND u.role = 'vendedor')");
    const noMeta = await first(env, `SELECT COUNT(*) n FROM vendors v WHERE kind = 'vendedor' AND active = 1 AND NOT EXISTS (SELECT 1 FROM metas m WHERE m.vendor_code = v.code AND m.period = ?)`, (range && range.b ? range.b.slice(0, 7) : ''));
    return json({
      counts: { users: await c('users'), vendors: await c('vendors'), clients: await c('clients'), sales_cd: await c('sales_cd'), sales_fd: await c('sales_fd'), sales_vd: await c('sales_vd'),
        cargas: await c('cargas'), contests: await c('contests'), sessions: await c('sessions'), audit: await c('audit') },
      range, days: lowDays, unassigned, noUser, noMeta: noMeta.n, closed_through: await closedThrough(env), iter: env.PBKDF2_ITER || DEFAULT_ITER,
    });
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function readContest(b) {
  const metric = b.metric;
  if (!['net', 'avance', 'clients', 'family', 'brand'].includes(metric)) throw new HttpError(400, 'Tipo de concurso inválido.');
  const name = String(b.name || '').trim().slice(0, 100);
  if (!name) throw new HttpError(400, 'Falta el nombre del concurso.');
  if (!isDate(b.start_date) || !isDate(b.end_date) || b.start_date > b.end_date) throw new HttpError(400, 'Fechas del concurso inválidas.');
  if ((metric === 'family' || metric === 'brand') && !String(b.filter || '').trim()) throw new HttpError(400, 'Indica la familia o marca del concurso.');
  const target = b.target === '' || b.target == null ? null : Number(b.target);
  if (target !== null && !(target >= 0)) throw new HttpError(400, 'Meta del concurso inválida.');
  return {
    name, description: String(b.description || '').slice(0, 400), metric, filter: ['family', 'brand'].includes(metric) ? String(b.filter).trim() : null,
    start_date: b.start_date, end_date: b.end_date, target, prize: String(b.prize || '').slice(0, 200),
    sellers_see_ranking: b.sellers_see_ranking ? 1 : 0, active: b.active === false ? 0 : 1,
  };
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e && e.stack || e);
      return json({ error: 'Error interno del servidor.' }, 500);
    }
  },
};
