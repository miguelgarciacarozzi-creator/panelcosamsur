// Regenera src/schema.js a partir de schema.sql (las tablas se crean solas al primer uso).
import fs from 'fs';
const sql = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
  .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const stmts = sql.split(';').map((s) => s.trim()).filter(Boolean);
fs.writeFileSync(new URL('../src/schema.js', import.meta.url),
  '// Generado por scripts/gen-schema.mjs desde schema.sql. No editar a mano.\nexport const SCHEMA = ' + JSON.stringify(stmts, null, 2) + ';\n');
console.log(stmts.length + ' sentencias');
