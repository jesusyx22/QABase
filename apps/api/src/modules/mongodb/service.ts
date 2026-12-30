import type {
  CreateMongoClusterInput,
  CreateMongoUserInput,
  MongoClusterSummary,
  MongoCollectionSummary,
  MongoCurrentOpItem,
  MongoDatabaseSummary,
  MongoIndexInfo,
  MongoRoleAssignment,
  MongoServerOverview,
  MongoTestConnectionResult,
  MongoUserActionResult,
  MongoUserView,
  MongoUsersResponse,
  RotateMongoUserPasswordInput,
  UpdateMongoClusterInput,
  UpdateMongoUserRolesInput,
} from '@qabase/shared'
import type { DatabaseSync } from 'node:sqlite'
import { insertAuditEvent } from '../../core/audit'
import { HttpError } from '../../core/errors'
import { inTransaction } from '../../core/transaction'
import type { Actor } from '../identity/actor'
import {
  defaultMongoClientFactory,
  type MongoClientAdapter,
  type MongoClientFactory,
} from './client'
import {
  deleteMongoUserCredential,
  findMongoClusterById,
  findMongoClusterBySlug,
  insertMongoCluster,
  listMongoClusters,
  listMongoUserCredentialsByCluster,
  type MongoClusterRow,
  updateMongoClusterRow,
  upsertMongoUserCredential,
} from './repository'
import {
  buildUserConnectionUri,
  decryptSecret,
  deriveVaultKey,
  encryptSecret,
  maskMongoUri,
  parseMongoUri,
} from './vault'

const ADMIN_ROLE_NAMES = new Set([
  'root',
  'userAdmin',
  'userAdminAnyDatabase',
  'dbAdminAnyDatabase',
  'readWriteAnyDatabase',
  'clusterAdmin',
  'hostManager',
  'backup',
  'restore',
])

export type MongoServiceDeps = {
  db: DatabaseSync
  sessionSecret: string
  clock: () => Date
  clientFactory?: MongoClientFactory
}

function slugifyClusterName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return base || 'cluster-mongo'
}

function toClusterSummary(
  row: MongoClusterRow,
  vaultKey: Buffer,
): MongoClusterSummary {
  const rawUri = decryptSecret(row.connectionUriEncrypted, vaultKey)
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    environment: row.environment,
    description: row.description,
    hostsSummary: row.hostsSummary,
    replicaSet: row.replicaSet,
    authSource: row.authSource,
    adminUsername: row.adminUsername,
    maskedUri: maskMongoUri(rawUri),
    isActive: row.isActive,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function requireCluster(
  db: DatabaseSync,
  clusterId: number,
): MongoClusterRow {
  const cluster = findMongoClusterById(db, clusterId)
  if (!cluster) {
    throw new HttpError('not_found', 404, 'Cluster MongoDB no encontrado.')
  }
  return cluster
}

function openClusterClient(
  deps: MongoServiceDeps,
  cluster: MongoClusterRow,
): { rawUri: string; client: MongoClientAdapter; vaultKey: Buffer } {
  if (!cluster.isActive) {
    throw new HttpError(
      'conflict',
      409,
      'El cluster está inactivo. Actívalo antes de consultar o operar sobre él.',
    )
  }
  const vaultKey = deriveVaultKey(deps.sessionSecret)
  const rawUri = decryptSecret(cluster.connectionUriEncrypted, vaultKey)
  const factory = deps.clientFactory ?? defaultMongoClientFactory
  return { rawUri, client: factory(rawUri), vaultKey }
}

function validateNonEmptyIdentifier(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 120 || /[\s/\\$"\0]/.test(trimmed)) {
    throw new HttpError('invalid_input', 400, `${label} inválido.`)
  }
  return trimmed
}

function validateRoles(roles: MongoRoleAssignment[]): MongoRoleAssignment[] {
  const seen = new Set<string>()
  const normalized: MongoRoleAssignment[] = []

  for (const item of roles) {
    const role = validateNonEmptyIdentifier(item.role, 'Rol')
    const db = validateNonEmptyIdentifier(item.db, 'Base de datos del rol')
    const key = `${db}\0${role}`
    if (seen.has(key)) continue
    seen.add(key)
    normalized.push({ role, db })
  }

  return normalized
}

function isAdminUser(roles: MongoRoleAssignment[]): boolean {
  return roles.some(
    (r) =>
      ADMIN_ROLE_NAMES.has(r.role) ||
      (r.db === 'admin' && (r.role === 'dbOwner' || r.role === 'readWrite')),
  )
}

function buildUserView(input: {
  id: string
  username: string
  authDb: string
  roles: MongoRoleAssignment[]
  mechanisms: string[]
  clusterUri: string
  storedEncryptedPassword?: string
  vaultKey: Buffer
}): MongoUserView {
  let plainPassword: string | undefined
  let hasStoredPassword = false
  if (input.storedEncryptedPassword) {
    plainPassword = decryptSecret(input.storedEncryptedPassword, input.vaultKey)
    hasStoredPassword = true
  }

  const targetDb =
    input.roles.find((r) => r.db !== 'admin')?.db ??
    (input.authDb !== 'admin' ? input.authDb : undefined)

  return {
    id: input.id,
    username: input.username,
    authDb: input.authDb,
    roles: input.roles,
    mechanisms: input.mechanisms,
    isAdmin: isAdminUser(input.roles),
    isSuspended: input.roles.length === 0,
    hasStoredPassword,
    connectionUri: buildUserConnectionUri(input.clusterUri, {
      username: input.username,
      password: plainPassword,
      authDb: input.authDb,
      targetDb,
    }),
  }
}

export function listClustersService(
  deps: MongoServiceDeps,
  options: { includeInactive?: boolean } = {},
): MongoClusterSummary[] {
  const vaultKey = deriveVaultKey(deps.sessionSecret)
  return listMongoClusters(deps.db, options).map((row) =>
    toClusterSummary(row, vaultKey),
  )
}

export function createClusterService(
  deps: MongoServiceDeps,
  actor: Actor,
  input: CreateMongoClusterInput,
): MongoClusterSummary {
  const name = input.name.trim()
  if (!name || name.length > 120) {
    throw new HttpError('invalid_input', 400, 'Nombre de cluster inválido.')
  }

  const description = (input.description ?? '').trim().slice(0, 300)
  const parsed = parseMongoUri(input.connectionUri)
  const vaultKey = deriveVaultKey(deps.sessionSecret)
  const encrypted = encryptSecret(input.connectionUri.trim(), vaultKey)

  const baseSlug = slugifyClusterName(name)
  let slug = baseSlug
  let suffix = 2
  while (findMongoClusterBySlug(deps.db, slug)) {
    slug = `${baseSlug}-${suffix}`.slice(0, 80)
    suffix += 1
  }

  const now = deps.clock().toISOString()

  const created = inTransaction(deps.db, () => {
    const row = insertMongoCluster(deps.db, {
      name,
      slug,
      environment: input.environment,
      description,
      hostsSummary: parsed.hostsSummary,
      replicaSet: parsed.replicaSet,
      authSource: parsed.authSource,
      adminUsername: parsed.username,
      connectionUriEncrypted: encrypted,
      now,
    })

    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_cluster',
        entityId: String(row.id),
        action: 'create',
        after: {
          name: row.name,
          environment: row.environment,
          hostsSummary: row.hostsSummary,
          replicaSet: row.replicaSet,
          authSource: row.authSource,
          adminUsername: row.adminUsername,
        },
      },
      now,
    )

    return row
  })

  return toClusterSummary(created, vaultKey)
}

export function updateClusterService(
  deps: MongoServiceDeps,
  actor: Actor,
  clusterId: number,
  input: UpdateMongoClusterInput,
): MongoClusterSummary {
  const current = requireCluster(deps.db, clusterId)
  const vaultKey = deriveVaultKey(deps.sessionSecret)
  const currentUri = decryptSecret(current.connectionUriEncrypted, vaultKey)

  const name = input.name !== undefined ? input.name.trim() : current.name
  if (!name || name.length > 120) {
    throw new HttpError('invalid_input', 400, 'Nombre de cluster inválido.')
  }

  const nextUri = input.connectionUri?.trim() || currentUri
  const parsed = parseMongoUri(nextUri)
  const encrypted = encryptSecret(nextUri, vaultKey)
  const now = deps.clock().toISOString()

  const updated = inTransaction(deps.db, () => {
    const row = updateMongoClusterRow(deps.db, {
      id: clusterId,
      name,
      slug: current.slug,
      environment: input.environment ?? current.environment,
      description:
        input.description !== undefined
          ? input.description.trim().slice(0, 300)
          : current.description,
      hostsSummary: parsed.hostsSummary,
      replicaSet: parsed.replicaSet,
      authSource: parsed.authSource,
      adminUsername: parsed.username,
      connectionUriEncrypted: encrypted,
      isActive: input.isActive ?? current.isActive,
      expectedVersion: input.version,
      now,
    })

    if (!row) {
      throw new HttpError(
        'conflict',
        409,
        'El cluster fue modificado por otro usuario. Recarga e inténtalo nuevamente.',
      )
    }

    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_cluster',
        entityId: String(row.id),
        action: 'update',
        before: {
          name: current.name,
          environment: current.environment,
          hostsSummary: current.hostsSummary,
          isActive: current.isActive,
        },
        after: {
          name: row.name,
          environment: row.environment,
          hostsSummary: row.hostsSummary,
          isActive: row.isActive,
        },
      },
      now,
    )

    return row
  })

  return toClusterSummary(updated, vaultKey)
}

export async function testClusterConnectionService(
  deps: MongoServiceDeps,
  clusterId: number,
): Promise<MongoTestConnectionResult> {
  const cluster = requireCluster(deps.db, clusterId)
  const vaultKey = deriveVaultKey(deps.sessionSecret)
  const rawUri = decryptSecret(cluster.connectionUriEncrypted, vaultKey)
  const factory = deps.clientFactory ?? defaultMongoClientFactory
  return factory(rawUri).testConnection()
}

export async function getClusterOverviewService(
  deps: MongoServiceDeps,
  clusterId: number,
): Promise<MongoServerOverview> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)
  return client.getServerOverview(cluster.id)
}

export async function listClusterUsersService(
  deps: MongoServiceDeps,
  clusterId: number,
): Promise<MongoUsersResponse> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client, rawUri, vaultKey } = openClusterClient(deps, cluster)
  const { users, availableRoles, databases } = await client.listUsersAndRoles()
  const credentials = listMongoUserCredentialsByCluster(deps.db, clusterId)

  const mappedUsers = users
    .map((user) =>
      buildUserView({
        ...user,
        clusterUri: rawUri,
        storedEncryptedPassword: credentials.get(
          `${user.authDb}\0${user.username}`,
        ),
        vaultKey,
      }),
    )
    .sort((a, b) => a.username.localeCompare(b.username))

  return {
    users: mappedUsers,
    availableRoles,
    databases,
  }
}

export async function createClusterUserService(
  deps: MongoServiceDeps,
  actor: Actor,
  clusterId: number,
  input: CreateMongoUserInput,
): Promise<MongoUserActionResult> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client, rawUri, vaultKey } = openClusterClient(deps, cluster)

  const username = validateNonEmptyIdentifier(input.username, 'Usuario')
  const authDb = validateNonEmptyIdentifier(input.authDb, 'Base de datos')
  if (!input.password || input.password.length < 6 || input.password.length > 200) {
    throw new HttpError(
      'invalid_input',
      400,
      'La contraseña debe tener entre 6 y 200 caracteres.',
    )
  }
  const roles = validateRoles(input.roles)
  if (roles.length === 0) {
    throw new HttpError(
      'invalid_input',
      400,
      'Debes asignar al menos un rol al crear el usuario.',
    )
  }

  await client.createUser({
    authDb,
    username,
    password: input.password,
    roles,
  })

  const now = deps.clock().toISOString()
  const encryptedPassword = encryptSecret(input.password, vaultKey)

  inTransaction(deps.db, () => {
    upsertMongoUserCredential(deps.db, {
      clusterId,
      authDb,
      username,
      passwordEncrypted: encryptedPassword,
      now,
    })

    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_user',
        entityId: `${clusterId}:${authDb}:${username}`,
        action: 'create',
        after: { clusterId, authDb, username, roles },
      },
      now,
    )
  })

  const user = buildUserView({
    id: `${authDb}.${username}`,
    username,
    authDb,
    roles,
    mechanisms: ['SCRAM-SHA-256'],
    clusterUri: rawUri,
    storedEncryptedPassword: encryptedPassword,
    vaultKey,
  })

  return {
    user,
    connectionUri: user.connectionUri,
  }
}

export async function updateClusterUserRolesService(
  deps: MongoServiceDeps,
  actor: Actor,
  clusterId: number,
  rawAuthDb: string,
  rawUsername: string,
  input: UpdateMongoUserRolesInput,
): Promise<MongoUserActionResult> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client, rawUri, vaultKey } = openClusterClient(deps, cluster)

  const authDb = validateNonEmptyIdentifier(rawAuthDb, 'Base de datos')
  const username = validateNonEmptyIdentifier(rawUsername, 'Usuario')
  const roles = validateRoles(input.roles)

  await client.updateUserRoles({ authDb, username, roles })

  const now = deps.clock().toISOString()
  inTransaction(deps.db, () => {
    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_user',
        entityId: `${clusterId}:${authDb}:${username}`,
        action: roles.length === 0 ? 'suspend' : 'update_roles',
        after: { clusterId, authDb, username, roles },
      },
      now,
    )
  })

  const credentials = listMongoUserCredentialsByCluster(deps.db, clusterId)
  const user = buildUserView({
    id: `${authDb}.${username}`,
    username,
    authDb,
    roles,
    mechanisms: ['SCRAM-SHA-256'],
    clusterUri: rawUri,
    storedEncryptedPassword: credentials.get(`${authDb}\0${username}`),
    vaultKey,
  })

  return {
    user,
    connectionUri: user.connectionUri,
  }
}

export async function rotateClusterUserPasswordService(
  deps: MongoServiceDeps,
  actor: Actor,
  clusterId: number,
  rawAuthDb: string,
  rawUsername: string,
  input: RotateMongoUserPasswordInput,
): Promise<MongoUserActionResult> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client, rawUri, vaultKey } = openClusterClient(deps, cluster)

  const authDb = validateNonEmptyIdentifier(rawAuthDb, 'Base de datos')
  const username = validateNonEmptyIdentifier(rawUsername, 'Usuario')
  if (!input.password || input.password.length < 6 || input.password.length > 200) {
    throw new HttpError(
      'invalid_input',
      400,
      'La nueva contraseña debe tener entre 6 y 200 caracteres.',
    )
  }

  await client.updateUserPassword({
    authDb,
    username,
    password: input.password,
  })

  const { users } = await client.listUsersAndRoles()
  const existing = users.find(
    (u) => u.authDb === authDb && u.username === username,
  )

  const now = deps.clock().toISOString()
  const encryptedPassword = encryptSecret(input.password, vaultKey)

  inTransaction(deps.db, () => {
    upsertMongoUserCredential(deps.db, {
      clusterId,
      authDb,
      username,
      passwordEncrypted: encryptedPassword,
      now,
    })

    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_user',
        entityId: `${clusterId}:${authDb}:${username}`,
        action: 'rotate_password',
        after: { clusterId, authDb, username },
      },
      now,
    )
  })

  const user = buildUserView({
    id: existing?.id ?? `${authDb}.${username}`,
    username,
    authDb,
    roles: existing?.roles ?? [],
    mechanisms: existing?.mechanisms ?? ['SCRAM-SHA-256'],
    clusterUri: rawUri,
    storedEncryptedPassword: encryptedPassword,
    vaultKey,
  })

  return {
    user,
    connectionUri: user.connectionUri,
  }
}

export async function dropClusterUserService(
  deps: MongoServiceDeps,
  actor: Actor,
  clusterId: number,
  rawAuthDb: string,
  rawUsername: string,
): Promise<void> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)

  const authDb = validateNonEmptyIdentifier(rawAuthDb, 'Base de datos')
  const username = validateNonEmptyIdentifier(rawUsername, 'Usuario')

  if (
    cluster.adminUsername &&
    username === cluster.adminUsername &&
    authDb === cluster.authSource
  ) {
    throw new HttpError(
      'conflict',
      409,
      'No puedes eliminar la cuenta administrativa configurada para este cluster.',
    )
  }

  await client.dropUser({ authDb, username })

  const now = deps.clock().toISOString()
  inTransaction(deps.db, () => {
    deleteMongoUserCredential(deps.db, clusterId, authDb, username)

    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_user',
        entityId: `${clusterId}:${authDb}:${username}`,
        action: 'drop',
        before: { clusterId, authDb, username },
      },
      now,
    )
  })
}

export async function listClusterDatabasesService(
  deps: MongoServiceDeps,
  clusterId: number,
): Promise<MongoDatabaseSummary[]> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)
  return client.listDatabases()
}

export async function listClusterCollectionsService(
  deps: MongoServiceDeps,
  clusterId: number,
  dbName: string,
): Promise<MongoCollectionSummary[]> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)
  return client.listCollections(validateNonEmptyIdentifier(dbName, 'Base de datos'))
}

export async function listCollectionIndexesService(
  deps: MongoServiceDeps,
  clusterId: number,
  dbName: string,
  collectionName: string,
): Promise<MongoIndexInfo[]> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)
  return client.listIndexes(
    validateNonEmptyIdentifier(dbName, 'Base de datos'),
    validateNonEmptyIdentifier(collectionName, 'Colección'),
  )
}

export async function listClusterOperationsService(
  deps: MongoServiceDeps,
  clusterId: number,
  options: { includeIdle?: boolean } = {},
): Promise<MongoCurrentOpItem[]> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)
  return client.listCurrentOps(options)
}

export async function killClusterOperationService(
  deps: MongoServiceDeps,
  actor: Actor,
  clusterId: number,
  opid: string,
): Promise<void> {
  const cluster = requireCluster(deps.db, clusterId)
  const { client } = openClusterClient(deps, cluster)
  const cleanOpid = opid.trim()
  if (!cleanOpid) {
    throw new HttpError('invalid_input', 400, 'Identificador de operación inválido.')
  }

  await client.killOp(cleanOpid)

  const now = deps.clock().toISOString()
  inTransaction(deps.db, () => {
    insertAuditEvent(
      deps.db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'mongodb',
        entityType: 'mongo_operation',
        entityId: `${clusterId}:${cleanOpid}`,
        action: 'kill_op',
        after: { clusterId, opid: cleanOpid },
      },
      now,
    )
  })
}
