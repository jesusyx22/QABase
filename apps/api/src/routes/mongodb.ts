import type {
  CreateMongoClusterInput,
  CreateMongoUserInput,
  RotateMongoUserPasswordInput,
  UpdateMongoClusterInput,
  UpdateMongoUserRolesInput,
} from '@qabase/shared'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { Clock } from '../core/clock'
import { actorFromSession } from '../modules/identity/session-actor'
import type { MongoClientFactory } from '../modules/mongodb/client'
import {
  createClusterService,
  createClusterUserService,
  dropClusterUserService,
  getClusterOverviewService,
  killClusterOperationService,
  listClusterCollectionsService,
  listClusterDatabasesService,
  listClusterOperationsService,
  listClusterUsersService,
  listClustersService,
  listCollectionIndexesService,
  rotateClusterUserPasswordService,
  testClusterConnectionService,
  updateClusterService,
  updateClusterUserRolesService,
  type MongoServiceDeps,
} from '../modules/mongodb/service'
import { requirePermission } from '../plugins/auth'

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const

const userParams = {
  type: 'object',
  required: ['id', 'authDb', 'username'],
  properties: {
    id: { type: 'integer', minimum: 1 },
    authDb: { type: 'string', minLength: 1, maxLength: 120 },
    username: { type: 'string', minLength: 1, maxLength: 120 },
  },
} as const

const roleSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['role', 'db'],
  properties: {
    role: { type: 'string', minLength: 1, maxLength: 120 },
    db: { type: 'string', minLength: 1, maxLength: 120 },
  },
} as const

const environments = ['qa', 'cert', 'dev', 'production', 'other'] as const

export type MongoRouteOptions = {
  db: DatabaseSync
  sessionSecret: string
  clock: Clock
  clientFactory?: MongoClientFactory
}

export function registerMongoRoutes(
  app: FastifyInstance,
  options: MongoRouteOptions,
): void {
  const deps: MongoServiceDeps = {
    db: options.db,
    sessionSecret: options.sessionSecret,
    clock: options.clock,
    clientFactory: options.clientFactory,
  }

  app.get('/api/mongodb/clusters', async (request) => {
    requirePermission(request, 'mongodb.ver')
    const query = request.query as { includeInactive?: string }
    return listClustersService(deps, {
      includeInactive: query.includeInactive === 'true',
    })
  })

  app.post(
    '/api/mongodb/clusters',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'environment', 'connectionUri'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            environment: { type: 'string', enum: [...environments] },
            description: { type: 'string', maxLength: 300 },
            connectionUri: { type: 'string', minLength: 10, maxLength: 1000 },
          },
        },
      },
    },
    async (request, reply) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const body = request.body as CreateMongoClusterInput
      const created = createClusterService(deps, actorFromSession(auth), body)
      reply.code(201).send(created)
    },
  )

  app.patch(
    '/api/mongodb/clusters/:id',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['version'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            environment: { type: 'string', enum: [...environments] },
            description: { type: 'string', maxLength: 300 },
            connectionUri: { type: 'string', minLength: 10, maxLength: 1000 },
            isActive: { type: 'boolean' },
            version: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id } = request.params as { id: number }
      const body = request.body as UpdateMongoClusterInput
      return updateClusterService(deps, actorFromSession(auth), id, body)
    },
  )

  app.post(
    '/api/mongodb/clusters/:id/test',
    { schema: { params: idParams } },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id } = request.params as { id: number }
      return testClusterConnectionService(deps, id)
    },
  )

  app.get(
    '/api/mongodb/clusters/:id/overview',
    { schema: { params: idParams } },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id } = request.params as { id: number }
      return getClusterOverviewService(deps, id)
    },
  )

  app.get(
    '/api/mongodb/clusters/:id/users',
    { schema: { params: idParams } },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id } = request.params as { id: number }
      return listClusterUsersService(deps, id)
    },
  )

  app.post(
    '/api/mongodb/clusters/:id/users',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['username', 'authDb', 'password', 'roles'],
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 120 },
            authDb: { type: 'string', minLength: 1, maxLength: 120 },
            password: { type: 'string', minLength: 6, maxLength: 200 },
            roles: {
              type: 'array',
              minItems: 1,
              maxItems: 50,
              items: roleSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id } = request.params as { id: number }
      const body = request.body as CreateMongoUserInput
      const result = await createClusterUserService(
        deps,
        actorFromSession(auth),
        id,
        body,
      )
      reply.code(201).send(result)
    },
  )

  app.patch(
    '/api/mongodb/clusters/:id/users/:authDb/:username/roles',
    {
      schema: {
        params: userParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['roles'],
          properties: {
            roles: {
              type: 'array',
              maxItems: 50,
              items: roleSchema,
            },
          },
        },
      },
    },
    async (request) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id, authDb, username } = request.params as {
        id: number
        authDb: string
        username: string
      }
      const body = request.body as UpdateMongoUserRolesInput
      return updateClusterUserRolesService(
        deps,
        actorFromSession(auth),
        id,
        authDb,
        username,
        body,
      )
    },
  )

  app.post(
    '/api/mongodb/clusters/:id/users/:authDb/:username/suspend',
    { schema: { params: userParams } },
    async (request) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id, authDb, username } = request.params as {
        id: number
        authDb: string
        username: string
      }
      return updateClusterUserRolesService(
        deps,
        actorFromSession(auth),
        id,
        authDb,
        username,
        { roles: [] },
      )
    },
  )

  app.post(
    '/api/mongodb/clusters/:id/users/:authDb/:username/password',
    {
      schema: {
        params: userParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['password'],
          properties: {
            password: { type: 'string', minLength: 6, maxLength: 200 },
          },
        },
      },
    },
    async (request) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id, authDb, username } = request.params as {
        id: number
        authDb: string
        username: string
      }
      const body = request.body as RotateMongoUserPasswordInput
      return rotateClusterUserPasswordService(
        deps,
        actorFromSession(auth),
        id,
        authDb,
        username,
        body,
      )
    },
  )

  app.delete(
    '/api/mongodb/clusters/:id/users/:authDb/:username',
    { schema: { params: userParams } },
    async (request) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id, authDb, username } = request.params as {
        id: number
        authDb: string
        username: string
      }
      await dropClusterUserService(
        deps,
        actorFromSession(auth),
        id,
        authDb,
        username,
      )
      return { ok: true }
    },
  )

  app.get(
    '/api/mongodb/clusters/:id/databases',
    { schema: { params: idParams } },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id } = request.params as { id: number }
      return listClusterDatabasesService(deps, id)
    },
  )

  app.get(
    '/api/mongodb/clusters/:id/databases/:dbName/collections',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'dbName'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            dbName: { type: 'string', minLength: 1, maxLength: 120 },
          },
        },
      },
    },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id, dbName } = request.params as { id: number; dbName: string }
      return listClusterCollectionsService(deps, id, dbName)
    },
  )

  app.get(
    '/api/mongodb/clusters/:id/databases/:dbName/collections/:collectionName/indexes',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'dbName', 'collectionName'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            dbName: { type: 'string', minLength: 1, maxLength: 120 },
            collectionName: { type: 'string', minLength: 1, maxLength: 120 },
          },
        },
      },
    },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id, dbName, collectionName } = request.params as {
        id: number
        dbName: string
        collectionName: string
      }
      return listCollectionIndexesService(deps, id, dbName, collectionName)
    },
  )

  app.get(
    '/api/mongodb/clusters/:id/operations',
    { schema: { params: idParams } },
    async (request) => {
      requirePermission(request, 'mongodb.ver')
      const { id } = request.params as { id: number }
      const query = request.query as { includeIdle?: string }
      return listClusterOperationsService(deps, id, {
        includeIdle: query.includeIdle === 'true',
      })
    },
  )

  app.post(
    '/api/mongodb/clusters/:id/operations/:opid/kill',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'opid'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            opid: { type: 'string', minLength: 1, maxLength: 120 },
          },
        },
      },
    },
    async (request) => {
      const auth = requirePermission(request, 'mongodb.gestionar')
      const { id, opid } = request.params as { id: number; opid: string }
      await killClusterOperationService(deps, actorFromSession(auth), id, opid)
      return { ok: true }
    },
  )
}
