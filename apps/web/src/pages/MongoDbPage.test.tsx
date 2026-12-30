import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoDbPage } from './MongoDbPage'
import * as mongoApi from '@/features/mongodb/api'

vi.mock('@/features/mongodb/api', () => ({
  requestMongoClusters: vi.fn(),
  requestCreateMongoCluster: vi.fn(),
  requestUpdateMongoCluster: vi.fn(),
  requestTestMongoCluster: vi.fn(),
  requestMongoOverview: vi.fn(),
  requestMongoUsers: vi.fn(),
  requestCreateMongoUser: vi.fn(),
  requestUpdateMongoUserRoles: vi.fn(),
  requestSuspendMongoUser: vi.fn(),
  requestRotateMongoUserPassword: vi.fn(),
  requestDropMongoUser: vi.fn(),
  requestMongoDatabases: vi.fn(),
  requestMongoCollections: vi.fn(),
  requestMongoIndexes: vi.fn(),
  requestMongoOperations: vi.fn(),
  requestKillMongoOperation: vi.fn(),
}))

let currentPermissions: string[] = ['mongodb.ver', 'mongodb.gestionar']

vi.mock('@/features/auth/useAuth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    session: {
      account: {
        id: 1,
        username: 'admin',
        role: { id: 1, name: 'Administrador', isProtected: true },
        permissions: currentPermissions,
      },
    },
    hasPermission: (permission: string) =>
      currentPermissions.includes(permission),
  }),
}))

function setupDefaultMocks() {
  vi.mocked(mongoApi.requestMongoClusters).mockResolvedValue([
    {
      id: 1,
      name: 'MongoDB Cert',
      slug: 'mongodb-cert',
      environment: 'cert',
      description: 'Cluster principal',
      hostsSummary: 'mongo01.local:27017 (+2)',
      replicaSet: 'losandesRSCert',
      authSource: 'admin',
      adminUsername: 'jarratia',
      maskedUri: 'mongodb://jarratia:******@mongo01.local:27017/?replicaSet=losandesRSCert',
      isActive: true,
      version: 1,
      createdAt: '2026-12-02T10:00:00.000Z',
      updatedAt: '2026-12-02T10:00:00.000Z',
    },
  ])

  vi.mocked(mongoApi.requestMongoOverview).mockResolvedValue({
    clusterId: 1,
    version: '7.0.14',
    host: 'mongo01.local:27017',
    process: 'mongod',
    uptimeSeconds: 90000,
    connectionsCurrent: 18,
    connectionsAvailable: 800,
    connectionsTotalCreated: 300,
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
        uptimeSeconds: 90000,
        lagSeconds: 0,
        self: true,
      },
    ],
  })

  vi.mocked(mongoApi.requestMongoUsers).mockResolvedValue({
    users: [
      {
        id: 'admin.jarratia',
        username: 'jarratia',
        authDb: 'admin',
        roles: [{ role: 'root', db: 'admin' }],
        mechanisms: ['SCRAM-SHA-256'],
        isAdmin: true,
        isSuspended: false,
        hasStoredPassword: false,
        connectionUri:
          'mongodb://jarratia:<CONTRASEÑA>@mongo01.local:27017/?replicaSet=losandesRSCert&authSource=admin',
      },
      {
        id: 'pagos_qa.testQABase',
        username: 'testQABase',
        authDb: 'pagos_qa',
        roles: [{ role: 'read', db: 'pagos_qa' }],
        mechanisms: ['SCRAM-SHA-256'],
        isAdmin: false,
        isSuspended: false,
        hasStoredPassword: true,
        connectionUri:
          'mongodb://testQABase:QaPass123@mongo01.local:27017/pagos_qa?replicaSet=losandesRSCert&authSource=pagos_qa',
      },
    ],
    availableRoles: [
      { role: 'read', db: 'admin', isBuiltin: true },
      { role: 'readWrite', db: 'admin', isBuiltin: true },
    ],
    databases: ['admin', 'pagos_qa'],
  })

  vi.mocked(mongoApi.requestMongoDatabases).mockResolvedValue([
    {
      name: 'pagos_qa',
      sizeOnDisk: 10485760,
      empty: false,
      dataSize: 4194304,
      storageSize: 6291456,
      indexSize: 1048576,
      collections: 1,
      objects: 500,
    },
  ])

  vi.mocked(mongoApi.requestMongoOperations).mockResolvedValue([
    {
      opid: '9001',
      op: 'query',
      ns: 'pagos_qa.tx',
      secsRunning: 12,
      clientIp: '10.4.24.18:55120',
      appName: 'MongoDB Compass',
      effectiveUsers: ['testQABase@pagos_qa'],
      commandSummary: 'find: tx',
      waitingForLock: false,
      active: true,
    },
  ])
}

beforeEach(() => {
  vi.clearAllMocks()
  currentPermissions = ['mongodb.ver', 'mongodb.gestionar']
  setupDefaultMocks()
})

afterEach(() => {
  cleanup()
})

describe('MongoDbPage', () => {
  it('muestra resumen del cluster, usuarios, bases de datos, operaciones y replica set', async () => {
    render(
      <MemoryRouter>
        <MongoDbPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('jarratia')).toBeInTheDocument()
      expect(screen.getByText('testQABase')).toBeInTheDocument()
    })

    expect(screen.getByText('v7.0.14')).toBeInTheDocument()

    // Cambiar a pestaña Bases de Datos
    fireEvent.click(
      screen.getByRole('tab', { name: /Bases de Datos y Colecciones/i }),
    )
    expect(screen.getByText('pagos_qa')).toBeInTheDocument()

    // Cambiar a pestaña Operaciones Activas
    fireEvent.click(screen.getByRole('tab', { name: /Operaciones Activas/i }))
    expect(screen.getByText('MongoDB Compass')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Terminar/i })).toBeInTheDocument()

    // Cambiar a pestaña Replica Set
    fireEvent.click(
      screen.getByRole('tab', { name: /Nodos y Replica Set/i }),
    )
    expect(screen.getByText('PRIMARY')).toBeInTheDocument()
  })

  it('oculta botones de gestión cuando solo se tiene mongodb.ver', async () => {
    currentPermissions = ['mongodb.ver']

    render(
      <MemoryRouter>
        <MongoDbPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('testQABase')).toBeInTheDocument()
    })

    expect(
      screen.queryByRole('button', { name: /Registrar cluster/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Nuevo usuario/i }),
    ).not.toBeInTheDocument()
  })
})
