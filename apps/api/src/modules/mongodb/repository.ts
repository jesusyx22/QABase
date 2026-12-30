import type { MongoEnvironment } from '@qabase/shared'
import type { DatabaseSync } from 'node:sqlite'

export type MongoClusterRow = {
  id: number
  name: string
  slug: string
  environment: MongoEnvironment
  description: string
  hostsSummary: string
  replicaSet: string | null
  authSource: string
  adminUsername: string
  connectionUriEncrypted: string
  isActive: boolean
  version: number
  createdAt: string
  updatedAt: string
}

type RawClusterRow = {
  id: number
  name: string
  slug: string
  environment: MongoEnvironment
  description: string
  hosts_summary: string
  replica_set: string | null
  auth_source: string
  admin_username: string
  connection_uri_encrypted: string
  is_active: number
  version: number
  created_at: string
  updated_at: string
}

function mapClusterRow(row: RawClusterRow): MongoClusterRow {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    environment: row.environment,
    description: row.description,
    hostsSummary: row.hosts_summary,
    replicaSet: row.replica_set,
    authSource: row.auth_source,
    adminUsername: row.admin_username,
    connectionUriEncrypted: row.connection_uri_encrypted,
    isActive: row.is_active === 1,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const CLUSTER_COLUMNS = `
  id, name, slug, environment, description, hosts_summary, replica_set,
  auth_source, admin_username, connection_uri_encrypted, is_active,
  version, created_at, updated_at
`

export function listMongoClusters(
  db: DatabaseSync,
  options: { includeInactive?: boolean } = {},
): MongoClusterRow[] {
  const sql = options.includeInactive
    ? `SELECT ${CLUSTER_COLUMNS} FROM mongo_clusters ORDER BY is_active DESC, name ASC, id ASC`
    : `SELECT ${CLUSTER_COLUMNS} FROM mongo_clusters WHERE is_active = 1 ORDER BY name ASC, id ASC`
  const rows = db.prepare(sql).all() as RawClusterRow[]
  return rows.map(mapClusterRow)
}

export function findMongoClusterById(
  db: DatabaseSync,
  id: number,
): MongoClusterRow | null {
  const row = db
    .prepare(`SELECT ${CLUSTER_COLUMNS} FROM mongo_clusters WHERE id = ?`)
    .get(id) as RawClusterRow | undefined
  return row ? mapClusterRow(row) : null
}

export function findMongoClusterBySlug(
  db: DatabaseSync,
  slug: string,
): MongoClusterRow | null {
  const row = db
    .prepare(`SELECT ${CLUSTER_COLUMNS} FROM mongo_clusters WHERE slug = ?`)
    .get(slug) as RawClusterRow | undefined
  return row ? mapClusterRow(row) : null
}

export function insertMongoCluster(
  db: DatabaseSync,
  input: {
    name: string
    slug: string
    environment: MongoEnvironment
    description: string
    hostsSummary: string
    replicaSet: string | null
    authSource: string
    adminUsername: string
    connectionUriEncrypted: string
    now: string
  },
): MongoClusterRow {
  const result = db
    .prepare(
      `INSERT INTO mongo_clusters (
         name, slug, environment, description, hosts_summary, replica_set,
         auth_source, admin_username, connection_uri_encrypted,
         is_active, version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    )
    .run(
      input.name,
      input.slug,
      input.environment,
      input.description,
      input.hostsSummary,
      input.replicaSet,
      input.authSource,
      input.adminUsername,
      input.connectionUriEncrypted,
      input.now,
      input.now,
    )

  return findMongoClusterById(db, Number(result.lastInsertRowid))!
}

export function updateMongoClusterRow(
  db: DatabaseSync,
  input: {
    id: number
    name: string
    slug: string
    environment: MongoEnvironment
    description: string
    hostsSummary: string
    replicaSet: string | null
    authSource: string
    adminUsername: string
    connectionUriEncrypted: string
    isActive: boolean
    expectedVersion: number
    now: string
  },
): MongoClusterRow | null {
  const result = db
    .prepare(
      `UPDATE mongo_clusters
          SET name = ?,
              slug = ?,
              environment = ?,
              description = ?,
              hosts_summary = ?,
              replica_set = ?,
              auth_source = ?,
              admin_username = ?,
              connection_uri_encrypted = ?,
              is_active = ?,
              version = version + 1,
              updated_at = ?
        WHERE id = ? AND version = ?`,
    )
    .run(
      input.name,
      input.slug,
      input.environment,
      input.description,
      input.hostsSummary,
      input.replicaSet,
      input.authSource,
      input.adminUsername,
      input.connectionUriEncrypted,
      input.isActive ? 1 : 0,
      input.now,
      input.id,
      input.expectedVersion,
    )

  if (result.changes === 0) {
    return null
  }
  return findMongoClusterById(db, input.id)
}

export function upsertMongoUserCredential(
  db: DatabaseSync,
  input: {
    clusterId: number
    authDb: string
    username: string
    passwordEncrypted: string
    now: string
  },
): void {
  db.prepare(
    `INSERT INTO mongo_user_credentials (
       cluster_id, auth_db, username, password_encrypted, updated_at
     ) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (cluster_id, auth_db, username) DO UPDATE SET
       password_encrypted = excluded.password_encrypted,
       updated_at = excluded.updated_at`,
  ).run(
    input.clusterId,
    input.authDb,
    input.username,
    input.passwordEncrypted,
    input.now,
  )
}

export function listMongoUserCredentialsByCluster(
  db: DatabaseSync,
  clusterId: number,
): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT auth_db, username, password_encrypted
         FROM mongo_user_credentials
        WHERE cluster_id = ?`,
    )
    .all(clusterId) as Array<{
    auth_db: string
    username: string
    password_encrypted: string
  }>

  const map = new Map<string, string>()
  for (const row of rows) {
    map.set(`${row.auth_db}\0${row.username}`, row.password_encrypted)
  }
  return map
}

export function deleteMongoUserCredential(
  db: DatabaseSync,
  clusterId: number,
  authDb: string,
  username: string,
): void {
  db.prepare(
    `DELETE FROM mongo_user_credentials
      WHERE cluster_id = ? AND auth_db = ? AND username = ?`,
  ).run(clusterId, authDb, username)
}
