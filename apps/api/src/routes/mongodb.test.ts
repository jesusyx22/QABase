import { PERMISSION_KEYS } from '@qabase/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import type { PasswordHasher } from '../core/security/password'
import { LoginThrottle } from '../core/security/throttle'
import { listAuditEvents } from '../core/audit'
import { findAccountById, findRoleBySeedKey } from '../modules/identity/repository'
import { createFirstAdmin } from '../modules/identity/service'
import { createUser } from '../modules/identity/users'
import type {
  MongoClientAdapter,
  MongoClientFactory,
  RawMongoUser,
} from '../modules/mongodb/client'
import { buildServer } from '../server'
import { createTestDatabase } from '../test/db'

const PASSWORD = 'correct horse battery staple'
const SECRET = 'test-secret-with-at-least-32-characters!!'
const ORIGIN = 'http://127.0.0.1:3000'
const SYNC_TOKEN = 'sync-token-with-at-least-32-characters!!'

const hasher: PasswordHasher = {
  async hash(password) {
    return `fake:${password}`
  },
  async verify(passwordHash, password) {
    return passwordHash === `fake:${password}`
  },
}

type FakeMongoState = {
  users: RawMongoUser[]
  killedOps: string[]
}

function createFakeMongoFactory(state: FakeMongoState): MongoClientFactory {
  return (): MongoClientAdapter => ({
    async testConnection() {
      return {
        ok: true,
        version: '7.0.14',
        replicaSet: 'losandesRSCert',
        primaryHost: 'mongo01.local:27017',
        latencyMs: 12,
      }
    },
    async getServerOverview(clusterId) {
      return {
        clusterId,
        version: '7.0.14',
        host: 'mongo01.local:27017',
        process: 'mongod',
        uptimeSeconds: 86400,
        connectionsCurrent: 24,
        connectionsAvailable: 816,
        connectionsTotalCreated: 420,
        memoryResidentMb: 1024,
        memoryVirtualMb: 2048,
        replicaSetName: 'losandesRSCert',
        primaryHost: 'mongo01.local:27017',
        members: [
          {
            id: 0,
            name: 'mongo01.local:27017',
            stateStr: 'PRIMARY',
            health: 1,
            uptimeSeconds: 86400,
            lagSeconds: 0,
            self: true,
          },
          {
            id: 1,
            name: 'mongo02.local:27017',
            stateStr: 'SECONDARY',
            health: 1,
            uptimeSeconds: 86390,
            lagSeconds: 1,
            self: false,
          },
        ],
      }
    },
    async listUsersAndRoles() {
      return {
        users: state.users.map((u) => ({ ...u, roles: [...u.roles] })),
        availableRoles: [
          { role: 'read', db: 'admin', isBuiltin: true },
          { role: 'readWrite', db: 'admin', isBuiltin: true },
          { role: 'root', db: 'admin', isBuiltin: true },
        ],
        databases: ['admin', 'pagos_qa'],
      }
    },
    async createUser({ authDb, username, roles }) {
      state.users.push({
        id: `${authDb}.${username}`,
        username,
        authDb,
        roles,
        mechanisms: ['SCRAM-SHA-256'],
      })
    },
    async updateUserRoles({ authDb, username, roles }) {
      const target = state.users.find(
        (u) => u.authDb === authDb && u.username === username,
      )
      if (target) {
        target.roles = roles
      }
    },
    async updateUserPassword() {
      // No-op en mock
    },
    async dropUser({ authDb, username }) {
      state.users = state.users.filter(
        (u) => !(u.authDb === authDb && u.username === username),
      )
    },
    async listDatabases() {
      return [
        {
          name: 'pagos_qa',
          sizeOnDisk: 10485760,
          empty: false,
          dataSize: 4194304,
          storageSize: 6291456,
          indexSize: 1048576,
          collections: 2,
          objects: 1250,
        },
      ]
    },
    async listCollections() {
      return [
        {
          name: 'transacciones',
          type: 'collection',
          count: 1250,
          size: 4194304,
          storageSize: 6291456,
          totalIndexSize: 1048576,
          avgObjSize: 3355,
          indexesCount: 2,
        },
      ]
    },
    async listIndexes() {
      return [
        {
          name: '_id_',
          key: { _id: 1 },
          unique: true,
          sparse: false,
          sizeBytes: 524288,
        },
      ]
    },
    async listCurrentOps() {
      return [
        {
          opid: '9001',
          op: 'query',
          ns: 'pagos_qa.transacciones',
          secsRunning: 4,
          clientIp: '10.4.24.18:55120',
          appName: 'MongoDB Compass',
          effectiveUsers: ['testQABase@pagos_qa'],
          commandSummary: 'find: transacciones',
          waitingForLock: false,
          active: true,
        },
      ]
    },
    async killOp(opid) {
      state.killedOps.push(opid)
    },
  })
}

const harnesses: Array<{ app: FastifyInstance; db: DatabaseSync }> = []

async function createHarness() {
  const db = createTestDatabase()
  const now = new Date('2026-12-02T12:00:00.000Z')
  const state: FakeMongoState = {
    users: [
      {
        id: 'admin.jarratia',
        username: 'jarratia',
        authDb: 'admin',
        roles: [{ role: 'root', db: 'admin' }],
        mechanisms: ['SCRAM-SHA-256'],
      },
    ],
    killedOps: [],
  }

  const app = await buildServer({
    db,
    webDistPath: '/nonexistent-web-dist',
    sessionSecret: SECRET,
    syncToken: SYNC_TOKEN,
    hasher,
    decoyHash: 'fake:decoy',
    clock: () => now,
    throttle: new LoginThrottle(() => now),
    allowedOrigins: new Set([ORIGIN]),
    mongoClientFactory: createFakeMongoFactory(state),
  })

  const adminId = await createFirstAdmin(
    { db, hasher },
    { username: 'admin', password: PASSWORD, now },
  )
  const admin = findAccountById(db, adminId)!
  harnesses.push({ app, db })
  return { app, db, now, admin, state }
}

afterEach(async () => {
  while (harnesses.length > 0) {
    const h = harnesses.pop()!
    await h.app.close()
    h.db.close()
  }
})

async function login(app: FastifyInstance, username = 'admin') {
  const res = await app.inject({
    method: 'POST',
    url: '/api/session',
    headers: { origin: ORIGIN },
    payload: { username, password: PASSWORD },
  })
  const cookie = res.cookies.find((c) => c.name === 'qabase_session')!.value
  return {
    cookie: `qabase_session=${cookie}`,
    origin: ORIGIN,
    'x-csrf-token': res.json().csrfToken as string,
  }
}

describe('rutas /api/mongodb', () => {
  it('gestiona clusters, usuarios, contraseñas, suspensión, baja y currentOp sin filtrar secretos', async () => {
    const { app, db, state } = await createHarness()
    const headers = await login(app)

    const createCluster = await app.inject({
      method: 'POST',
      url: '/api/mongodb/clusters',
      headers,
      payload: {
        name: 'MongoDB Cert',
        environment: 'cert',
        description: 'Cluster principal de certificación',
        connectionUri:
          'mongodb://jarratia:ClaveSecreta123@mongo01.local:27017,mongo02.local:27017/?replicaSet=losandesRSCert&authSource=admin',
      },
    })
    expect(createCluster.statusCode).toBe(201)
    const cluster = createCluster.json()
    expect(cluster.maskedUri).not.toContain('ClaveSecreta123')
    expect(cluster.hostsSummary).toBe('mongo01.local:27017 (+1)')

    const testRes = await app.inject({
      method: 'POST',
      url: `/api/mongodb/clusters/${cluster.id}/test`,
      headers,
    })
    expect(testRes.statusCode).toBe(200)
    expect(testRes.json()).toMatchObject({
      ok: true,
      replicaSet: 'losandesRSCert',
    })

    const createdUser = await app.inject({
      method: 'POST',
      url: `/api/mongodb/clusters/${cluster.id}/users`,
      headers,
      payload: {
        username: 'testQABase',
        authDb: 'pagos_qa',
        password: 'QaPassword#1',
        roles: [{ role: 'read', db: 'pagos_qa' }],
      },
    })
    expect(createdUser.statusCode).toBe(201)
    expect(createdUser.json().connectionUri).toContain('testQABase:QaPassword%231@')

    const usersList = await app.inject({
      method: 'GET',
      url: `/api/mongodb/clusters/${cluster.id}/users`,
      headers,
    })
    expect(usersList.statusCode).toBe(200)
    const testUser = usersList
      .json()
      .users.find((u: { username: string }) => u.username === 'testQABase')
    expect(testUser.hasStoredPassword).toBe(true)
    expect(testUser.connectionUri).toContain('QaPassword%231')

    const legacyUser = usersList
      .json()
      .users.find((u: { username: string }) => u.username === 'jarratia')
    expect(legacyUser.hasStoredPassword).toBe(false)
    expect(legacyUser.connectionUri).toContain('<CONTRASEÑA>')
    expect(legacyUser.isAdmin).toBe(true)

    const rotated = await app.inject({
      method: 'POST',
      url: `/api/mongodb/clusters/${cluster.id}/users/pagos_qa/testQABase/password`,
      headers,
      payload: { password: 'NuevaClave#2' },
    })
    expect(rotated.statusCode).toBe(200)
    expect(rotated.json().connectionUri).toContain('NuevaClave%232')

    const suspended = await app.inject({
      method: 'POST',
      url: `/api/mongodb/clusters/${cluster.id}/users/pagos_qa/testQABase/suspend`,
      headers,
    })
    expect(suspended.statusCode).toBe(200)
    expect(suspended.json().user.isSuspended).toBe(true)

    const dropped = await app.inject({
      method: 'DELETE',
      url: `/api/mongodb/clusters/${cluster.id}/users/pagos_qa/testQABase`,
      headers,
    })
    expect(dropped.statusCode).toBe(200)

    const killRes = await app.inject({
      method: 'POST',
      url: `/api/mongodb/clusters/${cluster.id}/operations/9001/kill`,
      headers,
    })
    expect(killRes.statusCode).toBe(200)
    expect(state.killedOps).toEqual(['9001'])

    const audit = listAuditEvents(db, 'mongo_user', `${cluster.id}:pagos_qa:testQABase`)
    expect(audit.map((a) => a.action)).toEqual([
      'create',
      'rotate_password',
      'suspend',
      'drop',
    ])
    const serializedAudit = JSON.stringify(audit)
    expect(serializedAudit).not.toContain('QaPassword#1')
    expect(serializedAudit).not.toContain('NuevaClave#2')
    expect(serializedAudit).not.toContain('ClaveSecreta123')
  })

  it('deniega acceso a roles sin permiso mongodb.ver / mongodb.gestionar', async () => {
    const { app, db, now, admin } = await createHarness()
    const consultaRole = findRoleBySeedKey(db, 'consulta')!
    await createUser(
      { db, hasher },
      {
        id: admin.id,
        username: admin.username,
        permissions: [...PERMISSION_KEYS],
      },
      {
        username: 'consulta_user',
        password: PASSWORD,
        roleId: consultaRole.id,
        now,
      },
    )

    const headers = await login(app, 'consulta_user')
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/mongodb/clusters',
      headers,
    })
    expect(listRes.statusCode).toBe(403)
  })
})
