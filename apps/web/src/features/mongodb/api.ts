import type {
  CreateMongoClusterInput,
  CreateMongoUserInput,
  MongoClusterSummary,
  MongoCollectionSummary,
  MongoCurrentOpItem,
  MongoDatabaseSummary,
  MongoIndexInfo,
  MongoServerOverview,
  MongoTestConnectionResult,
  MongoUserActionResult,
  MongoUsersResponse,
  RotateMongoUserPasswordInput,
  UpdateMongoClusterInput,
  UpdateMongoUserRolesInput,
} from '@qabase/shared'
import { apiFetch } from '@/lib/api'

export function requestMongoClusters(includeInactive = false) {
  const qs = includeInactive ? '?includeInactive=true' : ''
  return apiFetch<MongoClusterSummary[]>(`/api/mongodb/clusters${qs}`)
}

export function requestCreateMongoCluster(input: CreateMongoClusterInput) {
  return apiFetch<MongoClusterSummary>('/api/mongodb/clusters', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function requestUpdateMongoCluster(
  id: number,
  input: UpdateMongoClusterInput,
) {
  return apiFetch<MongoClusterSummary>(`/api/mongodb/clusters/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function requestTestMongoCluster(id: number) {
  return apiFetch<MongoTestConnectionResult>(`/api/mongodb/clusters/${id}/test`, {
    method: 'POST',
  })
}

export function requestMongoOverview(clusterId: number) {
  return apiFetch<MongoServerOverview>(
    `/api/mongodb/clusters/${clusterId}/overview`,
  )
}

export function requestMongoUsers(clusterId: number) {
  return apiFetch<MongoUsersResponse>(`/api/mongodb/clusters/${clusterId}/users`)
}

export function requestCreateMongoUser(
  clusterId: number,
  input: CreateMongoUserInput,
) {
  return apiFetch<MongoUserActionResult>(
    `/api/mongodb/clusters/${clusterId}/users`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  )
}

export function requestUpdateMongoUserRoles(
  clusterId: number,
  authDb: string,
  username: string,
  input: UpdateMongoUserRolesInput,
) {
  return apiFetch<MongoUserActionResult>(
    `/api/mongodb/clusters/${clusterId}/users/${encodeURIComponent(authDb)}/${encodeURIComponent(username)}/roles`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  )
}

export function requestSuspendMongoUser(
  clusterId: number,
  authDb: string,
  username: string,
) {
  return apiFetch<MongoUserActionResult>(
    `/api/mongodb/clusters/${clusterId}/users/${encodeURIComponent(authDb)}/${encodeURIComponent(username)}/suspend`,
    {
      method: 'POST',
    },
  )
}

export function requestRotateMongoUserPassword(
  clusterId: number,
  authDb: string,
  username: string,
  input: RotateMongoUserPasswordInput,
) {
  return apiFetch<MongoUserActionResult>(
    `/api/mongodb/clusters/${clusterId}/users/${encodeURIComponent(authDb)}/${encodeURIComponent(username)}/password`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  )
}

export function requestDropMongoUser(
  clusterId: number,
  authDb: string,
  username: string,
) {
  return apiFetch<{ ok: boolean }>(
    `/api/mongodb/clusters/${clusterId}/users/${encodeURIComponent(authDb)}/${encodeURIComponent(username)}`,
    {
      method: 'DELETE',
    },
  )
}

export function requestMongoDatabases(clusterId: number) {
  return apiFetch<MongoDatabaseSummary[]>(
    `/api/mongodb/clusters/${clusterId}/databases`,
  )
}

export function requestMongoCollections(clusterId: number, dbName: string) {
  return apiFetch<MongoCollectionSummary[]>(
    `/api/mongodb/clusters/${clusterId}/databases/${encodeURIComponent(dbName)}/collections`,
  )
}

export function requestMongoIndexes(
  clusterId: number,
  dbName: string,
  collectionName: string,
) {
  return apiFetch<MongoIndexInfo[]>(
    `/api/mongodb/clusters/${clusterId}/databases/${encodeURIComponent(dbName)}/collections/${encodeURIComponent(collectionName)}/indexes`,
  )
}

export function requestMongoOperations(
  clusterId: number,
  includeIdle = false,
) {
  const qs = includeIdle ? '?includeIdle=true' : ''
  return apiFetch<MongoCurrentOpItem[]>(
    `/api/mongodb/clusters/${clusterId}/operations${qs}`,
  )
}

export function requestKillMongoOperation(clusterId: number, opid: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/mongodb/clusters/${clusterId}/operations/${encodeURIComponent(opid)}/kill`,
    {
      method: 'POST',
    },
  )
}
