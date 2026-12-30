CREATE TABLE mongo_clusters (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  slug TEXT NOT NULL UNIQUE CHECK (length(trim(slug)) BETWEEN 1 AND 80),
  environment TEXT NOT NULL CHECK (environment IN ('qa', 'cert', 'dev', 'production', 'other')),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  hosts_summary TEXT NOT NULL CHECK (length(trim(hosts_summary)) BETWEEN 1 AND 300),
  replica_set TEXT,
  auth_source TEXT NOT NULL DEFAULT 'admin' CHECK (length(trim(auth_source)) BETWEEN 1 AND 120),
  admin_username TEXT NOT NULL DEFAULT '' CHECK (length(admin_username) <= 120),
  connection_uri_encrypted TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX mongo_clusters_active_idx ON mongo_clusters (is_active);

CREATE TABLE mongo_user_credentials (
  cluster_id INTEGER NOT NULL REFERENCES mongo_clusters(id) ON DELETE CASCADE,
  auth_db TEXT NOT NULL CHECK (length(trim(auth_db)) BETWEEN 1 AND 120),
  username TEXT NOT NULL CHECK (length(trim(username)) BETWEEN 1 AND 120),
  password_encrypted TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (cluster_id, auth_db, username)
);

INSERT OR IGNORE INTO permissions (key, description) VALUES
  ('mongodb.ver', 'Consultar clusters, salud del servidor, usuarios, bases de datos, colecciones, índices y operaciones activas.'),
  ('mongodb.gestionar', 'Registrar clusters, crear/editar usuarios, rotar contraseñas, suspender o dar de baja cuentas y terminar operaciones activas.');
