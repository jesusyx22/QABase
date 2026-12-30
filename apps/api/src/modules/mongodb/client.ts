import type {
  MongoCollectionSummary,
  MongoCurrentOpItem,
  MongoDatabaseSummary,
  MongoIndexInfo,
  MongoReplicaMember,
  MongoRoleAssignment,
  MongoRoleCatalogItem,
  MongoServerOverview,
  MongoTestConnectionResult,
} from '@qabase/shared'
import { MongoClient } from 'mongodb'
import { HttpError } from '../../core/errors'
import { normalizeMongoUriForDriver } from './vault'

export type RawMongoUser = {
  id: string
  username: string
  authDb: string
  roles: MongoRoleAssignment[]
  mechanisms: string[]
}

export type MongoClientAdapter = {
  testConnection(): Promise<MongoTestConnectionResult>
  getServerOverview(clusterId: number): Promise<MongoServerOverview>
  listUsersAndRoles(): Promise<{
    users: RawMongoUser[]
    availableRoles: MongoRoleCatalogItem[]
    databases: string[]
  }>
  createUser(input: {
    authDb: string
    username: string
    password: string
    roles: MongoRoleAssignment[]
  }): Promise<void>
  updateUserRoles(input: {
    authDb: string
    username: string
    roles: MongoRoleAssignment[]
  }): Promise<void>
  updateUserPassword(input: {
    authDb: string
    username: string
    password: string
  }): Promise<void>
  dropUser(input: { authDb: string; username: string }): Promise<void>
  listDatabases(): Promise<MongoDatabaseSummary[]>
  listCollections(dbName: string): Promise<MongoCollectionSummary[]>
  listIndexes(dbName: string, collectionName: string): Promise<MongoIndexInfo[]>
  listCurrentOps(options?: { includeIdle?: boolean }): Promise<MongoCurrentOpItem[]>
  killOp(opid: string): Promise<void>
}

export type MongoClientFactory = (connectionUri: string) => MongoClientAdapter

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function translateMongoError(error: unknown, actionLabel: string): HttpError {
  if (error instanceof HttpError) {
    return error
  }

  const err = error as {
    code?: number
    codeName?: string
    message?: string
    name?: string
  }

  const code = err?.code
  const message = err?.message ?? 'Error desconocido al conectar con MongoDB.'

  if (code === 51003 || code === 11000 || /already exists/i.test(message)) {
    return new HttpError('conflict', 409, 'El usuario ya existe en esa base de datos.')
  }
  if (code === 11 || /UserNotFound/i.test(err?.codeName ?? '') || /not found/i.test(message)) {
    return new HttpError('not_found', 404, 'El usuario o recurso no existe en MongoDB.')
  }
  if (code === 13 || /Unauthorized|not authorized/i.test(message)) {
    return new HttpError(
      'internal',
      502,
      `La cuenta administrativa del cluster no tiene permisos suficientes para ${actionLabel}.`,
    )
  }
  if (code === 18 || /Authentication failed/i.test(message)) {
    return new HttpError(
      'internal',
      502,
      'Autenticación rechazada por MongoDB. Verifica el usuario/clave del cluster.',
    )
  }
  if (
    err?.name === 'MongoServerSelectionError' ||
    err?.name === 'MongoNetworkTimeoutError' ||
    /timed out|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(message)
  ) {
    return new HttpError(
      'internal',
      502,
      `No se pudo alcanzar el servidor MongoDB al ${actionLabel}. Verifica red/firewall y estado del cluster.`,
    )
  }

  return new HttpError('internal', 502, `Error de MongoDB al ${actionLabel}: ${message}`)
}

async function withMongoClient<T>(
  rawUri: string,
  actionLabel: string,
  fn: (client: MongoClient) => Promise<T>,
): Promise<T> {
  const uri = normalizeMongoUriForDriver(rawUri)
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    socketTimeoutMS: 12000,
    maxPoolSize: 4,
    appName: 'QABase-Mongo-Central',
  })

  try {
    await client.connect()
    return await fn(client)
  } catch (error) {
    throw translateMongoError(error, actionLabel)
  } finally {
    await client.close().catch(() => {})
  }
}

function summarizeCommand(command: unknown): string {
  if (!command || typeof command !== 'object') {
    return ''
  }
  const entries = Object.entries(command as Record<string, unknown>)
  const firstEntry = entries[0]
  if (!firstEntry) {
    return ''
  }
  const [firstKey, firstVal] = firstEntry
  if (typeof firstVal === 'string') {
    return `${firstKey}: ${firstVal}`
  }
  return entries
    .slice(0, 3)
    .map(([k]) => k)
    .join(', ')
}

export const defaultMongoClientFactory: MongoClientFactory = (
  connectionUri: string,
): MongoClientAdapter => ({
  async testConnection() {
    const start = Date.now()
    return withMongoClient(connectionUri, 'probar conexión', async (client) => {
      const admin = client.db('admin')
      await admin.command({ ping: 1 })
      const buildInfo = await admin.command({ buildInfo: 1 })
      let replicaSet: string | null = null
      let primaryHost: string | null = null

      try {
        const rs = await admin.command({ replSetGetStatus: 1 })
        replicaSet = str(rs.set) || null
        const members = Array.isArray(rs.members) ? rs.members : []
        const primary = members.find(
          (m: Record<string, unknown>) => m.stateStr === 'PRIMARY',
        ) as Record<string, unknown> | undefined
        primaryHost = primary ? str(primary.name) || null : null
      } catch {
        // Standalone o sin permisos de replSetGetStatus
      }

      return {
        ok: true,
        version: str(buildInfo.version, 'desconocida'),
        replicaSet,
        primaryHost,
        latencyMs: Date.now() - start,
      }
    })
  },

  async getServerOverview(clusterId: number) {
    return withMongoClient(connectionUri, 'obtener estado del servidor', async (client) => {
      const admin = client.db('admin')
      const status = await admin.command({ serverStatus: 1 })

      const connections = (status.connections ?? {}) as Record<string, unknown>
      const mem = (status.mem ?? {}) as Record<string, unknown>

      let replicaSetName: string | null = null
      let primaryHost: string | null = null
      let members: MongoReplicaMember[] = []

      try {
        const rs = await admin.command({ replSetGetStatus: 1 })
        replicaSetName = str(rs.set) || null
        const rawMembers = Array.isArray(rs.members)
          ? (rs.members as Array<Record<string, unknown>>)
          : []

        const primaryMember = rawMembers.find((m) => m.stateStr === 'PRIMARY')
        primaryHost = primaryMember ? str(primaryMember.name) || null : null
        const primaryOptime =
          primaryMember?.optimeDate instanceof Date
            ? primaryMember.optimeDate.getTime()
            : null

        members = rawMembers.map((m) => {
          const optimeMs =
            m.optimeDate instanceof Date ? m.optimeDate.getTime() : null
          const lagSeconds =
            primaryOptime !== null && optimeMs !== null
              ? Math.max(0, Math.round((primaryOptime - optimeMs) / 1000))
              : null
          return {
            id: num(m._id, 0),
            name: str(m.name),
            stateStr: str(m.stateStr, 'UNKNOWN'),
            health: num(m.health, 0),
            uptimeSeconds:
              typeof m.uptime === 'number' ? Math.round(m.uptime) : null,
            lagSeconds,
            self: Boolean(m.self),
          }
        })
      } catch {
        // Servidor standalone o sin acceso a replSetGetStatus
      }

      return {
        clusterId,
        version: str(status.version, 'desconocida'),
        host: str(status.host),
        process: str(status.process, 'mongod'),
        uptimeSeconds: Math.round(num(status.uptime, 0)),
        connectionsCurrent: num(connections.current, 0),
        connectionsAvailable: num(connections.available, 0),
        connectionsTotalCreated: num(connections.totalCreated, 0),
        memoryResidentMb: num(mem.resident, 0),
        memoryVirtualMb: num(mem.virtual, 0),
        replicaSetName,
        primaryHost,
        members,
      }
    })
  },

  async listUsersAndRoles() {
    return withMongoClient(connectionUri, 'listar usuarios y roles', async (client) => {
      const admin = client.db('admin')
      const [usersResult, rolesResult, dbsResult] = await Promise.all([
        admin.command({
          usersInfo: { forAllDBs: true },
          showCredentials: false,
          showPrivileges: false,
        }),
        admin.command({ rolesInfo: 1, showBuiltinRoles: true }),
        admin.command({ listDatabases: 1, nameOnly: true }).catch(() => ({
          databases: [],
        })),
      ])

      const rawUsers = Array.isArray(usersResult.users)
        ? (usersResult.users as Array<Record<string, unknown>>)
        : []

      const users: RawMongoUser[] = rawUsers.map((u) => {
        const rawRoles = Array.isArray(u.roles)
          ? (u.roles as Array<Record<string, unknown>>)
          : []
        const mechanisms = Array.isArray(u.mechanisms)
          ? u.mechanisms.filter((m): m is string => typeof m === 'string')
          : []
        const authDb = str(u.db, 'admin')
        const username = str(u.user)
        return {
          id: str(u._id, `${authDb}.${username}`),
          username,
          authDb,
          roles: rawRoles.map((r) => ({
            role: str(r.role),
            db: str(r.db, authDb),
          })),
          mechanisms,
        }
      })

      const rawRoles = Array.isArray(rolesResult.roles)
        ? (rolesResult.roles as Array<Record<string, unknown>>)
        : []

      const availableRoles: MongoRoleCatalogItem[] = rawRoles.map((r) => ({
        role: str(r.role),
        db: str(r.db, 'admin'),
        isBuiltin: Boolean(r.isBuiltin),
      }))

      const databases = Array.isArray(dbsResult.databases)
        ? (dbsResult.databases as Array<Record<string, unknown>>)
            .map((d) => str(d.name))
            .filter(Boolean)
            .sort((a, b) => a.localeCompare(b))
        : []

      return { users, availableRoles, databases }
    })
  },

  async createUser(input) {
    await withMongoClient(connectionUri, 'crear usuario', async (client) => {
      await client.db(input.authDb).command({
        createUser: input.username,
        pwd: input.password,
        roles: input.roles,
      })
    })
  },

  async updateUserRoles(input) {
    await withMongoClient(connectionUri, 'actualizar roles', async (client) => {
      await client.db(input.authDb).command({
        updateUser: input.username,
        roles: input.roles,
      })
    })
  },

  async updateUserPassword(input) {
    await withMongoClient(connectionUri, 'cambiar contraseña', async (client) => {
      await client.db(input.authDb).command({
        updateUser: input.username,
        pwd: input.password,
      })
    })
  },

  async dropUser(input) {
    await withMongoClient(connectionUri, 'eliminar usuario', async (client) => {
      await client.db(input.authDb).command({
        dropUser: input.username,
      })
    })
  },

  async listDatabases() {
    return withMongoClient(connectionUri, 'listar bases de datos', async (client) => {
      const admin = client.db('admin')
      const result = await admin.command({ listDatabases: 1 })
      const rawDbs = Array.isArray(result.databases)
        ? (result.databases as Array<Record<string, unknown>>)
        : []

      const summaries = await Promise.all(
        rawDbs.map(async (entry) => {
          const name = str(entry.name)
          const sizeOnDisk = num(entry.sizeOnDisk, 0)
          const empty = Boolean(entry.empty)
          try {
            const stats = await client.db(name).command({ dbStats: 1, scale: 1 })
            return {
              name,
              sizeOnDisk,
              empty,
              dataSize: num(stats.dataSize, 0),
              storageSize: num(stats.storageSize, 0),
              indexSize: num(stats.indexSize, 0),
              collections: num(stats.collections, 0),
              objects: num(stats.objects, 0),
            }
          } catch {
            return {
              name,
              sizeOnDisk,
              empty,
              dataSize: 0,
              storageSize: 0,
              indexSize: 0,
              collections: 0,
              objects: 0,
            }
          }
        }),
      )

      return summaries.sort((a, b) => b.sizeOnDisk - a.sizeOnDisk)
    })
  },

  async listCollections(dbName) {
    return withMongoClient(connectionUri, 'listar colecciones', async (client) => {
      const db = client.db(dbName)
      const cols = await db.listCollections({}, { nameOnly: false }).toArray()

      const items = await Promise.all(
        cols.map(async (col) => {
          const name = str(col.name)
          const type = str(col.type, 'collection')
          if (type !== 'collection') {
            return {
              name,
              type,
              count: 0,
              size: 0,
              storageSize: 0,
              totalIndexSize: 0,
              avgObjSize: 0,
              indexesCount: 0,
            }
          }

          let count = 0
          let size = 0
          let storageSize = 0
          let totalIndexSize = 0
          let avgObjSize = 0
          let indexesCount = 0

          try {
            const agg = await db
              .collection(name)
              .aggregate([{ $collStats: { storageStats: {} } }])
              .toArray()
            const storage = (agg[0]?.storageStats ?? {}) as Record<string, unknown>
            count = num(storage.count, 0)
            size = num(storage.size, 0)
            storageSize = num(storage.storageSize, 0)
            totalIndexSize = num(storage.totalIndexSize, 0)
            avgObjSize = Math.round(num(storage.avgObjSize, 0))
            indexesCount = num(storage.nindexes, 0)
          } catch {
            try {
              const idxs = await db.collection(name).indexes()
              indexesCount = idxs.length
            } catch {
              // Sin permisos o colección temporal
            }
          }

          return {
            name,
            type,
            count,
            size,
            storageSize,
            totalIndexSize,
            avgObjSize,
            indexesCount,
          }
        }),
      )

      return items.sort((a, b) => b.size - a.size)
    })
  },

  async listIndexes(dbName, collectionName) {
    return withMongoClient(connectionUri, 'listar índices', async (client) => {
      const db = client.db(dbName)
      const collection = db.collection(collectionName)
      const indexes = await collection.indexes()

      let indexSizes: Record<string, number> = {}
      try {
        const agg = await collection
          .aggregate([{ $collStats: { storageStats: {} } }])
          .toArray()
        const storage = (agg[0]?.storageStats ?? {}) as Record<string, unknown>
        if (storage.indexSizes && typeof storage.indexSizes === 'object') {
          indexSizes = storage.indexSizes as Record<string, number>
        }
      } catch {
        // Ignorar si no soporta $collStats
      }

      return indexes.map((idx) => {
        const name = str(idx.name)
        return {
          name,
          key: (idx.key ?? {}) as Record<string, number | string>,
          unique: Boolean(idx.unique),
          sparse: Boolean(idx.sparse),
          sizeBytes:
            typeof indexSizes[name] === 'number' ? indexSizes[name] : null,
        }
      })
    })
  },

  async listCurrentOps(options = {}) {
    return withMongoClient(connectionUri, 'consultar operaciones activas', async (client) => {
      const admin = client.db('admin')
      const includeIdle = Boolean(options.includeIdle)
      const ops = await admin
        .aggregate([
          {
            $currentOp: {
              allUsers: true,
              idleConnections: includeIdle,
              idleSessions: includeIdle,
            },
          },
        ])
        .toArray()

      return ops
        .filter((doc) => doc.opid !== undefined && doc.opid !== null)
        .map((doc) => {
          const users = Array.isArray(doc.effectiveUsers)
            ? (doc.effectiveUsers as Array<Record<string, unknown>>).map(
                (u) => `${str(u.user)}@${str(u.db, 'admin')}`,
              )
            : []
          const clientMetadata = (doc.clientMetadata ?? {}) as Record<string, unknown>
          const appObj = (clientMetadata.application ?? {}) as Record<string, unknown>
          const appName = str(doc.appName) || str(appObj.name) || null
          return {
            opid: String(doc.opid),
            op: str(doc.op, 'none'),
            ns: str(doc.ns),
            secsRunning: num(doc.secs_running, 0),
            clientIp: str(doc.client) || null,
            appName,
            effectiveUsers: users,
            commandSummary: summarizeCommand(doc.command),
            waitingForLock: Boolean(doc.waitingForLock),
            active: Boolean(doc.active),
          }
        })
        .sort((a, b) => b.secsRunning - a.secsRunning)
    })
  },

  async killOp(opid) {
    await withMongoClient(connectionUri, 'terminar operación', async (client) => {
      const numericOpid = Number(opid)
      const opTarget =
        Number.isInteger(numericOpid) && String(numericOpid) === opid
          ? numericOpid
          : opid
      await client.db('admin').command({ killOp: 1, op: opTarget })
    })
  },
})
