export type MongoEnvironment = 'qa' | 'cert' | 'dev' | 'production' | 'other'

export type MongoClusterSummary = {
  id: number
  name: string
  slug: string
  environment: MongoEnvironment
  description: string
  hostsSummary: string
  replicaSet: string | null
  authSource: string
  adminUsername: string
  maskedUri: string
  isActive: boolean
  version: number
  createdAt: string
  updatedAt: string
}

export type CreateMongoClusterInput = {
  name: string
  environment: MongoEnvironment
  description?: string
  connectionUri: string
}

export type UpdateMongoClusterInput = {
  name?: string
  environment?: MongoEnvironment
  description?: string
  connectionUri?: string
  isActive?: boolean
  version: number
}

export type MongoTestConnectionResult = {
  ok: boolean
  version: string
  replicaSet: string | null
  primaryHost: string | null
  latencyMs: number
}

export type MongoReplicaMember = {
  id: number
  name: string
  stateStr: string
  health: number
  uptimeSeconds: number | null
  lagSeconds: number | null
  self: boolean
}

export type MongoServerOverview = {
  clusterId: number
  version: string
  host: string
  process: string
  uptimeSeconds: number
  connectionsCurrent: number
  connectionsAvailable: number
  connectionsTotalCreated: number
  memoryResidentMb: number
  memoryVirtualMb: number
  replicaSetName: string | null
  primaryHost: string | null
  members: MongoReplicaMember[]
}

export type MongoRoleAssignment = {
  role: string
  db: string
}

export type MongoRoleCatalogItem = {
  role: string
  db: string
  isBuiltin: boolean
}

export type MongoUserView = {
  id: string
  username: string
  authDb: string
  roles: MongoRoleAssignment[]
  mechanisms: string[]
  isAdmin: boolean
  isSuspended: boolean
  hasStoredPassword: boolean
  connectionUri: string
}

export type MongoUsersResponse = {
  users: MongoUserView[]
  availableRoles: MongoRoleCatalogItem[]
  databases: string[]
}

export type CreateMongoUserInput = {
  username: string
  authDb: string
  password: string
  roles: MongoRoleAssignment[]
}

export type UpdateMongoUserRolesInput = {
  roles: MongoRoleAssignment[]
}

export type RotateMongoUserPasswordInput = {
  password: string
}

export type MongoUserActionResult = {
  user: MongoUserView
  connectionUri: string
}

export type MongoDatabaseSummary = {
  name: string
  sizeOnDisk: number
  empty: boolean
  dataSize: number
  storageSize: number
  indexSize: number
  collections: number
  objects: number
}

export type MongoCollectionSummary = {
  name: string
  type: string
  count: number
  size: number
  storageSize: number
  totalIndexSize: number
  avgObjSize: number
  indexesCount: number
}

export type MongoIndexInfo = {
  name: string
  key: Record<string, number | string>
  unique: boolean
  sparse: boolean
  sizeBytes: number | null
}

export type MongoCurrentOpItem = {
  opid: string
  op: string
  ns: string
  secsRunning: number
  clientIp: string | null
  appName: string | null
  effectiveUsers: string[]
  commandSummary: string
  waitingForLock: boolean
  active: boolean
}
