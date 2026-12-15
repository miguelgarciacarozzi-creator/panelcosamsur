-- Panel de ventas CRMC · esquema D1 (SQLite)
-- Ejecutar una vez:  npm run db:remote   (y  npm run db:local  para pruebas)

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('dev','admin','jefe','supervisor','vendedor')),
  vendor_code TEXT,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  view_as INTEGER,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  username TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

-- Vendedores y canales detectados en el Excel (columna KOFULIDO / NOKOFU)
CREATE TABLE IF NOT EXISTS vendors (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'vendedor' CHECK (kind IN ('vendedor','canal')),
  supervisor_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT,
  rubro TEXT,
  zona TEXT
);

-- Venta neta por día · vendedor · cliente
CREATE TABLE IF NOT EXISTS sales_cd (
  date TEXT NOT NULL,
  vendor_code TEXT NOT NULL,
  client_id TEXT NOT NULL,
  net REAL NOT NULL DEFAULT 0,
  ncv REAL NOT NULL DEFAULT 0,
  docs INTEGER NOT NULL DEFAULT 0,
  lines INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, vendor_code, client_id)
);
CREATE INDEX IF NOT EXISTS idx_cd_vendor ON sales_cd (vendor_code, date);

-- Resumen por día · vendedor (se recalcula al publicar una carga; hace rápidos los paneles)
CREATE TABLE IF NOT EXISTS sales_vd (
  date TEXT NOT NULL,
  vendor_code TEXT NOT NULL,
  net REAL NOT NULL DEFAULT 0,
  ncv REAL NOT NULL DEFAULT 0,
  docs INTEGER NOT NULL DEFAULT 0,
  lines INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, vendor_code)
);

-- Venta neta por día · vendedor · familia · marca
CREATE TABLE IF NOT EXISTS sales_fd (
  date TEXT NOT NULL,
  vendor_code TEXT NOT NULL,
  family TEXT NOT NULL,
  brand TEXT NOT NULL,
  net REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (date, vendor_code, family, brand)
);
CREATE INDEX IF NOT EXISTS idx_fd_vendor ON sales_fd (vendor_code, date);

-- Borrador de una carga (se publica de forma atómica)
CREATE TABLE IF NOT EXISTS stg_cd (
  carga_id INTEGER NOT NULL,
  date TEXT NOT NULL, vendor_code TEXT NOT NULL, client_id TEXT NOT NULL,
  net REAL, ncv REAL, docs INTEGER, lines INTEGER
);
CREATE INDEX IF NOT EXISTS idx_stg_cd ON stg_cd (carga_id);
CREATE TABLE IF NOT EXISTS stg_fd (
  carga_id INTEGER NOT NULL,
  date TEXT NOT NULL, vendor_code TEXT NOT NULL, family TEXT, brand TEXT, net REAL
);
CREATE INDEX IF NOT EXISTS idx_stg_fd ON stg_fd (carga_id);
CREATE TABLE IF NOT EXISTS stg_cl (
  carga_id INTEGER NOT NULL,
  id TEXT, name TEXT, rubro TEXT, zona TEXT
);
CREATE INDEX IF NOT EXISTS idx_stg_cl ON stg_cl (carga_id);
CREATE TABLE IF NOT EXISTS stg_vd (
  carga_id INTEGER NOT NULL,
  code TEXT, name TEXT
);

CREATE TABLE IF NOT EXISTS cargas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL,
  date_from TEXT,
  date_to TEXT,
  dates_json TEXT,
  rows_src INTEGER,
  net_total REAL,
  last_partial INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'borrador',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS metas (
  period TEXT NOT NULL,
  vendor_code TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (period, vendor_code)
);

-- Solo excepciones al calendario por defecto (lun-sáb = 1, domingo = 0)
CREATE TABLE IF NOT EXISTS calendar (
  date TEXT PRIMARY KEY,
  weight REAL NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS contests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  metric TEXT NOT NULL CHECK (metric IN ('net','avance','clients','family','brand')),
  filter TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  target REAL,
  prize TEXT,
  sellers_see_ranking INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit (id DESC);
