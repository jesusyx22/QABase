import type {
  MongoClusterSummary,
  MongoCollectionSummary,
  MongoCurrentOpItem,
  MongoDatabaseSummary,
  MongoIndexInfo,
  MongoServerOverview,
  MongoTestConnectionResult,
  MongoUserView,
  MongoUsersResponse,
} from '@qabase/shared'
import {
  Activity,
  CheckCircle2,
  Copy,
  Database,
  KeyRound,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCog,
  UserMinus,
  Users,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useAuth } from '@/features/auth/useAuth'
import {
  requestKillMongoOperation,
  requestMongoClusters,
  requestMongoCollections,
  requestMongoDatabases,
  requestMongoIndexes,
  requestMongoOperations,
  requestMongoOverview,
  requestMongoUsers,
  requestTestMongoCluster,
} from '@/features/mongodb/api'
import { ClusterFormDialog } from '@/features/mongodb/ClusterFormDialog'
import {
  formatBytes,
  formatUptime,
  mongoEnvironmentLabel,
} from '@/features/mongodb/format'
import {
  ConfirmMongoUserActionDialog,
  CopyConnectionUriDialog,
  CreateMongoUserDialog,
  EditMongoUserRolesDialog,
  RotateMongoPasswordDialog,
} from '@/features/mongodb/MongoUserDialogs'
import { errorMessage } from '@/lib/format'

type MongoTab = 'users' | 'databases' | 'operations' | 'replicaset'
type UserFilterType = 'all' | 'admins' | 'standard' | 'suspended' | 'vault'

export function MongoDbPage() {
  const { session } = useAuth()
  const canManage =
    session?.account.permissions.includes('mongodb.gestionar') ?? false

  const [clusters, setClusters] = useState<MongoClusterSummary[]>([])
  const [clustersLoaded, setClustersLoaded] = useState(false)
  const [clustersError, setClustersError] = useState<string | null>(null)
  const [selectedClusterId, setSelectedClusterId] = useState<number | null>(null)

  const [activeTab, setActiveTab] = useState<MongoTab>('users')
  const [refreshTick, setRefreshTick] = useState(0)

  const [overview, setOverview] = useState<MongoServerOverview | null>(null)
  const [usersData, setUsersData] = useState<MongoUsersResponse | null>(null)
  const [databases, setDatabases] = useState<MongoDatabaseSummary[]>([])
  const [operations, setOperations] = useState<MongoCurrentOpItem[]>([])
  const [includeIdleOps, setIncludeIdleOps] = useState(false)

  const [loadedClusterKey, setLoadedClusterKey] = useState<string | null>(null)
  const [clusterDataError, setClusterDataError] = useState<string | null>(null)

  const [selectedDb, setSelectedDb] = useState<string | null>(null)
  const [collections, setCollections] = useState<MongoCollectionSummary[]>([])
  const [collectionsLoading, setCollectionsLoading] = useState(false)
  const [selectedCollection, setSelectedCollection] = useState<string | null>(
    null,
  )
  const [indexes, setIndexes] = useState<MongoIndexInfo[]>([])
  const [indexesLoading, setIndexesLoading] = useState(false)

  const [testResult, setTestResult] = useState<MongoTestConnectionResult | null>(
    null,
  )
  const [testError, setTestError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)

  const [userSearch, setUserSearch] = useState('')
  const [userFilterType, setUserFilterType] = useState<UserFilterType>('all')
  const [userFilterDb, setUserFilterDb] = useState<string>('all')

  const [clusterDialogOpen, setClusterDialogOpen] = useState(false)
  const [editingCluster, setEditingCluster] =
    useState<MongoClusterSummary | null>(null)
  const [createUserOpen, setCreateUserOpen] = useState(false)
  const [rolesDialogUser, setRolesDialogUser] = useState<MongoUserView | null>(
    null,
  )
  const [passwordDialogUser, setPasswordDialogUser] =
    useState<MongoUserView | null>(null)
  const [copyDialogUser, setCopyDialogUser] = useState<MongoUserView | null>(
    null,
  )
  const [confirmUserAction, setConfirmUserAction] = useState<{
    mode: 'suspend' | 'drop'
    user: MongoUserView
  } | null>(null)

  const [killingOpId, setKillingOpId] = useState<string | null>(null)
  const [opActionError, setOpActionError] = useState<string | null>(null)

  const applyClustersList = useCallback(
    (list: MongoClusterSummary[], preferredId?: number) => {
      setClusters(list)
      setClustersError(null)
      setClustersLoaded(true)
      setSelectedClusterId((prev) => {
        if (preferredId && list.some((c) => c.id === preferredId)) {
          return preferredId
        }
        if (prev && list.some((c) => c.id === prev)) {
          return prev
        }
        return list.find((c) => c.isActive)?.id ?? list[0]?.id ?? null
      })
    },
    [],
  )

  const loadClusters = useCallback(
    async (preferredId?: number) => {
      try {
        const list = await requestMongoClusters(true)
        applyClustersList(list, preferredId)
      } catch (err) {
        setClustersError(
          errorMessage(err, 'No se pudo cargar la lista de clusters MongoDB.'),
        )
        setClustersLoaded(true)
      }
    },
    [applyClustersList],
  )

  useEffect(() => {
    let cancelled = false
    requestMongoClusters(true)
      .then((list) => {
        if (!cancelled) applyClustersList(list)
      })
      .catch((err) => {
        if (cancelled) return
        setClustersError(
          errorMessage(err, 'No se pudo cargar la lista de clusters MongoDB.'),
        )
        setClustersLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [applyClustersList])

  const selectedCluster = useMemo(
    () => clusters.find((c) => c.id === selectedClusterId) ?? null,
    [clusters, selectedClusterId],
  )

  const targetClusterKey =
    selectedCluster && selectedCluster.isActive
      ? `${selectedCluster.id}:${refreshTick}`
      : null

  const loadingClusterData =
    targetClusterKey !== null && loadedClusterKey !== targetClusterKey

  useEffect(() => {
    if (!selectedCluster || !selectedCluster.isActive || !targetClusterKey) {
      return
    }
    let cancelled = false
    const clusterId = selectedCluster.id

    Promise.all([
      requestMongoOverview(clusterId),
      requestMongoUsers(clusterId),
      requestMongoDatabases(clusterId),
      requestMongoOperations(clusterId, includeIdleOps),
    ])
      .then(([ov, us, dbs, ops]) => {
        if (cancelled) return
        setOverview(ov)
        setUsersData(us)
        setDatabases(dbs)
        setOperations(ops)
        setClusterDataError(null)
        setLoadedClusterKey(targetClusterKey)
      })
      .catch((err) => {
        if (cancelled) return
        setClusterDataError(
          errorMessage(err, 'No se pudo consultar el cluster MongoDB.'),
        )
        setLoadedClusterKey(targetClusterKey)
      })

    return () => {
      cancelled = true
    }
  }, [selectedCluster, targetClusterKey, includeIdleOps])

  const handleRefreshAll = () => {
    setTestResult(null)
    setTestError(null)
    setRefreshTick((t) => t + 1)
  }

  const handleTestConnection = async () => {
    if (!selectedCluster) return
    setTesting(true)
    setTestError(null)
    setTestResult(null)
    try {
      const res = await requestTestMongoCluster(selectedCluster.id)
      setTestResult(res)
    } catch (err) {
      setTestError(
        errorMessage(err, 'No se pudo establecer conexión con el cluster.'),
      )
    } finally {
      setTesting(false)
    }
  }

  const handleSelectDatabase = async (dbName: string) => {
    if (!selectedCluster) return
    setSelectedDb(dbName)
    setSelectedCollection(null)
    setIndexes([])
    setCollectionsLoading(true)
    try {
      const list = await requestMongoCollections(selectedCluster.id, dbName)
      setCollections(list)
    } catch (err) {
      setClusterDataError(
        errorMessage(err, `No se pudieron listar colecciones de ${dbName}.`),
      )
      setCollections([])
    } finally {
      setCollectionsLoading(false)
    }
  }

  const handleSelectCollection = async (collectionName: string) => {
    if (!selectedCluster || !selectedDb) return
    setSelectedCollection(collectionName)
    setIndexesLoading(true)
    try {
      const list = await requestMongoIndexes(
        selectedCluster.id,
        selectedDb,
        collectionName,
      )
      setIndexes(list)
    } catch (err) {
      setClusterDataError(
        errorMessage(
          err,
          `No se pudieron listar los índices de ${collectionName}.`,
        ),
      )
      setIndexes([])
    } finally {
      setIndexesLoading(false)
    }
  }

  const handleRefreshOperations = async () => {
    if (!selectedCluster) return
    try {
      const ops = await requestMongoOperations(
        selectedCluster.id,
        includeIdleOps,
      )
      setOperations(ops)
      setOpActionError(null)
    } catch (err) {
      setOpActionError(
        errorMessage(err, 'No se pudieron actualizar las operaciones activas.'),
      )
    }
  }

  const handleKillOp = async (opid: string) => {
    if (!selectedCluster) return
    setKillingOpId(opid)
    setOpActionError(null)
    try {
      await requestKillMongoOperation(selectedCluster.id, opid)
      await handleRefreshOperations()
    } catch (err) {
      setOpActionError(errorMessage(err, `No se pudo terminar op ${opid}.`))
    } finally {
      setKillingOpId(null)
    }
  }

  const filteredUsers = useMemo(() => {
    const users = usersData?.users ?? []
    const needle = userSearch.trim().toLowerCase()
    return users.filter((user) => {
      if (userFilterType === 'admins' && !user.isAdmin) return false
      if (userFilterType === 'standard' && (user.isAdmin || user.isSuspended))
        return false
      if (userFilterType === 'suspended' && !user.isSuspended) return false
      if (userFilterType === 'vault' && !user.hasStoredPassword) return false

      if (userFilterDb !== 'all') {
        const touchesDb =
          user.authDb === userFilterDb ||
          user.roles.some((r) => r.db === userFilterDb)
        if (!touchesDb) return false
      }

      if (!needle) return true
      const rolesText = user.roles
        .map((r) => `${r.role}@${r.db}`)
        .join(' ')
        .toLowerCase()
      return (
        user.username.toLowerCase().includes(needle) ||
        user.authDb.toLowerCase().includes(needle) ||
        rolesText.includes(needle)
      )
    })
  }, [usersData, userSearch, userFilterType, userFilterDb])

  const totalStorageBytes = useMemo(
    () => databases.reduce((acc, db) => acc + db.sizeOnDisk, 0),
    [databases],
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Centralita MongoDB
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Administración de usuarios, roles, cadenas de conexión, bases de
            datos y actividad en tiempo real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage ? (
            <Button
              type="button"
              onClick={() => {
                setEditingCluster(null)
                setClusterDialogOpen(true)
              }}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Registrar cluster
            </Button>
          ) : null}
        </div>
      </div>

      {clustersError ? (
        <Alert variant="destructive">
          <AlertTitle>Error al cargar clusters</AlertTitle>
          <AlertDescription>{clustersError}</AlertDescription>
        </Alert>
      ) : null}

      {!clustersLoaded ? (
        <Card>
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-20 w-full" />
          </CardContent>
        </Card>
      ) : clusters.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Sin clusters MongoDB registrados</CardTitle>
            <CardDescription>
              Registra tu primer servidor o Replica Set MongoDB on-premise para
              administrar usuarios, permisos y almacenamiento desde QABase.
            </CardDescription>
          </CardHeader>
          {canManage ? (
            <CardContent>
              <Button
                type="button"
                onClick={() => {
                  setEditingCluster(null)
                  setClusterDialogOpen(true)
                }}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Registrar primer cluster
              </Button>
            </CardContent>
          ) : null}
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-end justify-between gap-4 p-4">
              <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-[260px] space-y-1.5">
                  <Label htmlFor="mongo-cluster-selector">
                    Cluster seleccionado
                  </Label>
                  <Select
                    value={selectedCluster ? String(selectedCluster.id) : ''}
                    onValueChange={(value) => {
                      const nextId = Number(value)
                      setSelectedClusterId(nextId)
                      setSelectedDb(null)
                      setSelectedCollection(null)
                      setCollections([])
                      setIndexes([])
                      setTestResult(null)
                      setTestError(null)
                    }}
                  >
                    <SelectTrigger id="mongo-cluster-selector">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {clusters.map((cluster) => (
                        <SelectItem key={cluster.id} value={String(cluster.id)}>
                          {cluster.name} ({mongoEnvironmentLabel(cluster.environment)})
                          {cluster.isActive ? '' : ' — Inactivo'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedCluster ? (
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="outline"
                        className={
                          selectedCluster.isActive
                            ? 'border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]'
                            : 'text-muted-foreground'
                        }
                      >
                        {selectedCluster.isActive ? 'Activo' : 'Inactivo'}
                      </Badge>
                      <Badge variant="outline">
                        {mongoEnvironmentLabel(selectedCluster.environment)}
                      </Badge>
                      {selectedCluster.replicaSet ? (
                        <Badge variant="outline" className="font-mono">
                          RS: {selectedCluster.replicaSet}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="font-mono text-muted-foreground">
                      {selectedCluster.hostsSummary} · authSource:{' '}
                      {selectedCluster.authSource}
                    </p>
                  </div>
                ) : null}
              </div>

              {selectedCluster ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleTestConnection}
                    disabled={testing}
                  >
                    <PlugZap className="mr-1.5 h-4 w-4" />
                    {testing ? 'Probando...' : 'Probar conexión'}
                  </Button>
                  {canManage ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEditingCluster(selectedCluster)
                        setClusterDialogOpen(true)
                      }}
                    >
                      <Pencil className="mr-1.5 h-4 w-4" />
                      Editar
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRefreshAll}
                    disabled={loadingClusterData || !selectedCluster.isActive}
                  >
                    <RefreshCw
                      className={`mr-1.5 h-4 w-4 ${loadingClusterData ? 'animate-spin' : ''}`}
                    />
                    Refrescar
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {testResult ? (
            <Alert>
              <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
              <AlertTitle>Conexión exitosa ({testResult.latencyMs} ms)</AlertTitle>
              <AlertDescription>
                MongoDB v{testResult.version}
                {testResult.replicaSet
                  ? ` · Replica Set ${testResult.replicaSet}`
                  : ''}
                {testResult.primaryHost
                  ? ` · Primary: ${testResult.primaryHost}`
                  : ''}
              </AlertDescription>
            </Alert>
          ) : null}

          {testError ? (
            <Alert variant="destructive">
              <XCircle className="h-4 w-4" />
              <AlertTitle>Fallo en prueba de conexión</AlertTitle>
              <AlertDescription>{testError}</AlertDescription>
            </Alert>
          ) : null}

          {clusterDataError ? (
            <Alert variant="destructive">
              <AlertTitle>No se pudo consultar el servidor</AlertTitle>
              <AlertDescription>{clusterDataError}</AlertDescription>
            </Alert>
          ) : null}

          {selectedCluster && !selectedCluster.isActive ? (
            <Alert>
              <AlertDescription>
                Este cluster está marcado como inactivo. Edítalo para activarlo y
                consultar sus datos.
              </AlertDescription>
            </Alert>
          ) : null}

          {selectedCluster?.isActive ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Motor & Versión</CardDescription>
                    <CardTitle className="font-mono text-lg tabular-nums">
                      {loadingClusterData ? (
                        <Skeleton className="h-6 w-28" />
                      ) : overview ? (
                        `v${overview.version}`
                      ) : (
                        '—'
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    {overview?.replicaSetName
                      ? `Replica Set: ${overview.replicaSetName}`
                      : 'Instancia standalone'}
                    {overview
                      ? ` · Uptime ${formatUptime(overview.uptimeSeconds)}`
                      : ''}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Usuarios MongoDB</CardDescription>
                    <CardTitle className="text-lg tabular-nums">
                      {loadingClusterData ? (
                        <Skeleton className="h-6 w-20" />
                      ) : (
                        (usersData?.users.length ?? 0)
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    {usersData
                      ? `${usersData.users.filter((u) => u.isAdmin).length} admin · ${usersData.users.filter((u) => u.isSuspended).length} suspendidos`
                      : '—'}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Conexiones & Memoria</CardDescription>
                    <CardTitle className="text-lg tabular-nums">
                      {loadingClusterData ? (
                        <Skeleton className="h-6 w-24" />
                      ) : overview ? (
                        `${overview.connectionsCurrent} activas`
                      ) : (
                        '—'
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground tabular-nums">
                    {overview
                      ? `${overview.connectionsAvailable} disp. · RAM ${overview.memoryResidentMb} MB`
                      : '—'}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Almacenamiento total</CardDescription>
                    <CardTitle className="text-lg tabular-nums">
                      {loadingClusterData ? (
                        <Skeleton className="h-6 w-24" />
                      ) : (
                        formatBytes(totalStorageBytes)
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground tabular-nums">
                    {databases.length} bases de datos ·{' '}
                    {operations.filter((o) => o.active).length} ops activas
                  </CardContent>
                </Card>
              </div>

              <div
                role="tablist"
                aria-label="Secciones de MongoDB"
                className="flex flex-wrap gap-1 border-b border-border"
              >
                {(
                  [
                    { id: 'users', label: 'Usuarios y Accesos', icon: Users },
                    {
                      id: 'databases',
                      label: 'Bases de Datos y Colecciones',
                      icon: Database,
                    },
                    {
                      id: 'operations',
                      label: 'Operaciones Activas',
                      icon: Activity,
                    },
                    {
                      id: 'replicaset',
                      label: 'Nodos y Replica Set',
                      icon: Server,
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={[
                        'inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                        isActive
                          ? 'border-primary text-foreground'
                          : 'border-transparent text-muted-foreground hover:text-foreground',
                      ].join(' ')}
                    >
                      <Icon className="h-4 w-4" />
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {activeTab === 'users' ? (
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
                    <div>
                      <CardTitle>Usuarios del servidor</CardTitle>
                      <CardDescription>
                        Cuentas registradas en <span className="font-mono">admin</span>{' '}
                        y bases de datos específicas.
                      </CardDescription>
                    </div>
                    {canManage ? (
                      <Button
                        type="button"
                        onClick={() => setCreateUserOpen(true)}
                      >
                        <Plus className="mr-1.5 h-4 w-4" />
                        Nuevo usuario
                      </Button>
                    ) : null}
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="mongo-user-search">Buscar</Label>
                        <Input
                          id="mongo-user-search"
                          value={userSearch}
                          onChange={(e) => setUserSearch(e.target.value)}
                          placeholder="Usuario, rol o base de datos..."
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="mongo-user-type-filter">Perfil</Label>
                        <Select
                          value={userFilterType}
                          onValueChange={(v) =>
                            setUserFilterType((v as UserFilterType) ?? 'all')
                          }
                        >
                          <SelectTrigger id="mongo-user-type-filter">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">Todos</SelectItem>
                            <SelectItem value="admins">
                              Administradores
                            </SelectItem>
                            <SelectItem value="standard">Estándar</SelectItem>
                            <SelectItem value="suspended">
                              Suspendidos (sin roles)
                            </SelectItem>
                            <SelectItem value="vault">
                              Con clave en bóveda QABase
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="mongo-user-db-filter">
                          Base de datos
                        </Label>
                        <Select
                          value={userFilterDb}
                          onValueChange={(v) => setUserFilterDb(v ?? 'all')}
                        >
                          <SelectTrigger id="mongo-user-db-filter">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">Todas las BDs</SelectItem>
                            {(usersData?.databases ?? []).map((db) => (
                              <SelectItem key={db} value={db}>
                                {db}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {loadingClusterData ? (
                      <div className="space-y-2">
                        <Skeleton className="h-10 w-full" />
                        <Skeleton className="h-10 w-full" />
                        <Skeleton className="h-10 w-full" />
                      </div>
                    ) : filteredUsers.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        No hay usuarios que coincidan con los filtros actuales.
                      </p>
                    ) : (
                      <div className="overflow-x-auto border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Usuario</TableHead>
                              <TableHead>Auth DB</TableHead>
                              <TableHead>Estado</TableHead>
                              <TableHead>Roles y Permisos</TableHead>
                              <TableHead>Cadena</TableHead>
                              <TableHead className="text-right">
                                Acciones
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {filteredUsers.map((user) => (
                              <TableRow key={user.id}>
                                <TableCell className="font-mono text-xs font-semibold">
                                  <div className="flex items-center gap-1.5">
                                    <span>{user.username}</span>
                                    {user.isAdmin ? (
                                      <Badge variant="outline">
                                        <ShieldCheck className="mr-1 h-3 w-3" />
                                        Admin
                                      </Badge>
                                    ) : null}
                                  </div>
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {user.authDb}
                                </TableCell>
                                <TableCell>
                                  {user.isSuspended ? (
                                    <Badge
                                      variant="outline"
                                      className="text-muted-foreground"
                                    >
                                      Suspendido
                                    </Badge>
                                  ) : (
                                    <Badge
                                      variant="outline"
                                      className="border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]"
                                    >
                                      Activo
                                    </Badge>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-wrap gap-1">
                                    {user.roles.length === 0 ? (
                                      <span className="text-xs text-muted-foreground">
                                        Sin roles
                                      </span>
                                    ) : (
                                      user.roles.map((r) => (
                                        <Badge
                                          key={`${r.db}:${r.role}`}
                                          variant="outline"
                                          className="font-mono text-[11px]"
                                        >
                                          {r.role}@{r.db}
                                        </Badge>
                                      ))
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-xs"
                                    onClick={() => setCopyDialogUser(user)}
                                  >
                                    <Copy className="mr-1 h-3 w-3" />
                                    {user.hasStoredPassword
                                      ? 'URI completa'
                                      : 'Plantilla'}
                                  </Button>
                                </TableCell>
                                <TableCell className="text-right">
                                  {canManage ? (
                                    <div className="inline-flex flex-wrap justify-end gap-1">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        title="Editar permisos"
                                        aria-label={`Editar permisos de ${user.username}`}
                                        onClick={() => setRolesDialogUser(user)}
                                      >
                                        <UserCog className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        title="Cambiar contraseña"
                                        aria-label={`Cambiar contraseña de ${user.username}`}
                                        onClick={() =>
                                          setPasswordDialogUser(user)
                                        }
                                      >
                                        <KeyRound className="h-3.5 w-3.5" />
                                      </Button>
                                      {!user.isSuspended ? (
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon"
                                          className="h-7 w-7"
                                          title="Suspender usuario"
                                          aria-label={`Suspender usuario ${user.username}`}
                                          onClick={() =>
                                            setConfirmUserAction({
                                              mode: 'suspend',
                                              user,
                                            })
                                          }
                                        >
                                          <UserMinus className="h-3.5 w-3.5" />
                                        </Button>
                                      ) : null}
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7 text-[var(--danger)]"
                                        title="Eliminar de MongoDB"
                                        aria-label={`Eliminar usuario ${user.username}`}
                                        onClick={() =>
                                          setConfirmUserAction({
                                            mode: 'drop',
                                            user,
                                          })
                                        }
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">
                                      Solo lectura
                                    </span>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ) : null}

              {activeTab === 'databases' ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle>Bases de datos ({databases.length})</CardTitle>
                      <CardDescription>
                        Selecciona una base de datos para inspeccionar sus
                        colecciones e índices.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="overflow-x-auto border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Base de datos</TableHead>
                              <TableHead className="text-right">
                                Disco
                              </TableHead>
                              <TableHead className="text-right">
                                Datos
                              </TableHead>
                              <TableHead className="text-right">
                                Índices
                              </TableHead>
                              <TableHead className="text-right">Cols</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {databases.map((db) => (
                              <TableRow
                                key={db.name}
                                className={
                                  selectedDb === db.name
                                    ? 'bg-muted/70'
                                    : 'cursor-pointer hover:bg-muted/40'
                                }
                                onClick={() => handleSelectDatabase(db.name)}
                              >
                                <TableCell className="font-mono text-xs font-semibold">
                                  {db.name}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  {formatBytes(db.sizeOnDisk)}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  {formatBytes(db.dataSize)}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  {formatBytes(db.indexSize)}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  {db.collections}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </CardContent>
                  </Card>

                  <div className="space-y-4">
                    <Card>
                      <CardHeader>
                        <CardTitle>
                          {selectedDb
                            ? `Colecciones de ${selectedDb}`
                            : 'Colecciones'}
                        </CardTitle>
                        <CardDescription>
                          {selectedDb
                            ? 'Haz clic en una colección para ver sus índices.'
                            : 'Elige una base de datos en la tabla izquierda.'}
                        </CardDescription>
                      </CardHeader>
                      <CardContent>
                        {!selectedDb ? (
                          <p className="py-6 text-center text-sm text-muted-foreground">
                            Ninguna base de datos seleccionada.
                          </p>
                        ) : collectionsLoading ? (
                          <Skeleton className="h-32 w-full" />
                        ) : collections.length === 0 ? (
                          <p className="py-6 text-center text-sm text-muted-foreground">
                            No hay colecciones en esta base de datos.
                          </p>
                        ) : (
                          <div className="max-h-72 overflow-auto border border-border">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead>Colección</TableHead>
                                  <TableHead className="text-right">
                                    Docs
                                  </TableHead>
                                  <TableHead className="text-right">
                                    Datos
                                  </TableHead>
                                  <TableHead className="text-right">
                                    Índices
                                  </TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {collections.map((col) => (
                                  <TableRow
                                    key={col.name}
                                    className={
                                      selectedCollection === col.name
                                        ? 'bg-muted/70'
                                        : 'cursor-pointer hover:bg-muted/40'
                                    }
                                    onClick={() =>
                                      handleSelectCollection(col.name)
                                    }
                                  >
                                    <TableCell className="font-mono text-xs font-semibold">
                                      {col.name}
                                    </TableCell>
                                    <TableCell className="text-right font-mono text-xs tabular-nums">
                                      {col.count.toLocaleString('es-PE')}
                                    </TableCell>
                                    <TableCell className="text-right font-mono text-xs tabular-nums">
                                      {formatBytes(col.size)}
                                    </TableCell>
                                    <TableCell className="text-right font-mono text-xs tabular-nums">
                                      {col.indexesCount} (
                                      {formatBytes(col.totalIndexSize)})
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        )}
                      </CardContent>
                    </Card>

                    {selectedCollection ? (
                      <Card>
                        <CardHeader>
                          <CardTitle>
                            Índices de {selectedDb}.{selectedCollection}
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          {indexesLoading ? (
                            <Skeleton className="h-24 w-full" />
                          ) : (
                            <div className="overflow-x-auto border border-border">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>Nombre</TableHead>
                                    <TableHead>Llave</TableHead>
                                    <TableHead>Atributos</TableHead>
                                    <TableHead className="text-right">
                                      Tamaño
                                    </TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {indexes.map((idx) => (
                                    <TableRow key={idx.name}>
                                      <TableCell className="font-mono text-xs font-semibold">
                                        {idx.name}
                                      </TableCell>
                                      <TableCell className="font-mono text-xs">
                                        {JSON.stringify(idx.key)}
                                      </TableCell>
                                      <TableCell className="text-xs">
                                        {idx.unique ? 'UNIQUE ' : ''}
                                        {idx.sparse ? 'SPARSE' : ''}
                                        {!idx.unique && !idx.sparse ? '—' : ''}
                                      </TableCell>
                                      <TableCell className="text-right font-mono text-xs tabular-nums">
                                        {idx.sizeBytes !== null
                                          ? formatBytes(idx.sizeBytes)
                                          : '—'}
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {activeTab === 'operations' ? (
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
                    <div>
                      <CardTitle>Operaciones y conexiones en vivo</CardTitle>
                      <CardDescription>
                        Lectura instantánea de <span className="font-mono">$currentOp</span>{' '}
                        para detectar quién está conectado o qué consulta tarda.
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={includeIdleOps}
                          onChange={(e) => setIncludeIdleOps(e.target.checked)}
                          className="h-4 w-4 accent-primary"
                        />
                        Incluir conexiones inactivas
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleRefreshOperations}
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        Actualizar
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {opActionError ? (
                      <Alert variant="destructive">
                        <AlertDescription>{opActionError}</AlertDescription>
                      </Alert>
                    ) : null}

                    {operations.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        No hay operaciones activas en este instante.
                      </p>
                    ) : (
                      <div className="overflow-x-auto border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>OpID</TableHead>
                              <TableHead>Usuario(s)</TableHead>
                              <TableHead>IP Cliente</TableHead>
                              <TableHead>Aplicación</TableHead>
                              <TableHead>Namespace</TableHead>
                              <TableHead>Operación</TableHead>
                              <TableHead className="text-right">
                                Duración
                              </TableHead>
                              {canManage ? (
                                <TableHead className="text-right">
                                  Acción
                                </TableHead>
                              ) : null}
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {operations.map((op) => (
                              <TableRow key={op.opid}>
                                <TableCell className="font-mono text-xs tabular-nums">
                                  {op.opid}
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {op.effectiveUsers.length > 0
                                    ? op.effectiveUsers.join(', ')
                                    : 'Sistema'}
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {op.clientIp ?? '—'}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {op.appName ?? '—'}
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {op.ns || '—'}
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {op.op}
                                  {op.commandSummary
                                    ? ` (${op.commandSummary})`
                                    : ''}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  <Badge
                                    variant="outline"
                                    className={
                                      op.secsRunning >= 30
                                        ? 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
                                        : op.secsRunning >= 5
                                          ? 'border-[var(--warning)]/40 bg-[var(--warning)]/10 text-[var(--warning)]'
                                          : ''
                                    }
                                  >
                                    {op.secsRunning}s
                                  </Badge>
                                </TableCell>
                                {canManage ? (
                                  <TableCell className="text-right">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-7 text-xs text-[var(--danger)]"
                                      disabled={killingOpId === op.opid}
                                      onClick={() => handleKillOp(op.opid)}
                                    >
                                      <ShieldAlert className="mr-1 h-3 w-3" />
                                      {killingOpId === op.opid
                                        ? 'Terminando...'
                                        : 'Terminar'}
                                    </Button>
                                  </TableCell>
                                ) : null}
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ) : null}

              {activeTab === 'replicaset' ? (
                <Card>
                  <CardHeader>
                    <CardTitle>
                      {overview?.replicaSetName
                        ? `Replica Set: ${overview.replicaSetName}`
                        : 'Topología del servidor'}
                    </CardTitle>
                    <CardDescription>
                      Estado de salud, rol actual y desfase de replicación por
                      nodo.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {!overview || overview.members.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        El servidor está corriendo en modo standalone o no
                        reporta miembros de Replica Set.
                      </p>
                    ) : (
                      <div className="overflow-x-auto border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Nodo / Host</TableHead>
                              <TableHead>Estado</TableHead>
                              <TableHead>Salud</TableHead>
                              <TableHead className="text-right">
                                Lag replicación
                              </TableHead>
                              <TableHead className="text-right">
                                Uptime
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {overview.members.map((member) => (
                              <TableRow key={member.id}>
                                <TableCell className="font-mono text-xs font-semibold">
                                  {member.name}
                                  {member.self ? ' (conectado)' : ''}
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant="outline"
                                    className={
                                      member.stateStr === 'PRIMARY'
                                        ? 'border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]'
                                        : ''
                                    }
                                  >
                                    {member.stateStr}
                                  </Badge>
                                </TableCell>
                                <TableCell>
                                  {member.health === 1 ? (
                                    <Badge
                                      variant="outline"
                                      className="border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]"
                                    >
                                      Saludable (1)
                                    </Badge>
                                  ) : (
                                    <Badge
                                      variant="outline"
                                      className="border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]"
                                    >
                                      Caído ({member.health})
                                    </Badge>
                                  )}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  {member.lagSeconds !== null
                                    ? `${member.lagSeconds}s`
                                    : '—'}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs tabular-nums">
                                  {member.uptimeSeconds !== null
                                    ? formatUptime(member.uptimeSeconds)
                                    : '—'}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ) : null}
            </>
          ) : null}
        </>
      )}

      {clusterDialogOpen ? (
        <ClusterFormDialog
          key={editingCluster ? `edit-${editingCluster.id}` : 'new-cluster'}
          open={clusterDialogOpen}
          cluster={editingCluster}
          onOpenChange={setClusterDialogOpen}
          onSaved={(saved) => {
            void loadClusters(saved.id)
            setRefreshTick((t) => t + 1)
          }}
        />
      ) : null}

      {createUserOpen && selectedCluster ? (
        <CreateMongoUserDialog
          key={`create-user-${selectedCluster.id}`}
          open={createUserOpen}
          clusterId={selectedCluster.id}
          databases={usersData?.databases ?? []}
          availableRoles={usersData?.availableRoles ?? []}
          onOpenChange={setCreateUserOpen}
          onCreated={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}

      {rolesDialogUser && selectedCluster ? (
        <EditMongoUserRolesDialog
          key={`roles-${rolesDialogUser.id}`}
          open={true}
          clusterId={selectedCluster.id}
          user={rolesDialogUser}
          databases={usersData?.databases ?? []}
          availableRoles={usersData?.availableRoles ?? []}
          onOpenChange={(open) => {
            if (!open) setRolesDialogUser(null)
          }}
          onUpdated={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}

      {passwordDialogUser && selectedCluster ? (
        <RotateMongoPasswordDialog
          key={`pwd-${passwordDialogUser.id}`}
          open={true}
          clusterId={selectedCluster.id}
          user={passwordDialogUser}
          onOpenChange={(open) => {
            if (!open) setPasswordDialogUser(null)
          }}
          onRotated={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}

      {copyDialogUser ? (
        <CopyConnectionUriDialog
          key={`copy-${copyDialogUser.id}`}
          open={true}
          user={copyDialogUser}
          databases={usersData?.databases ?? []}
          onOpenChange={(open) => {
            if (!open) setCopyDialogUser(null)
          }}
        />
      ) : null}

      {confirmUserAction && selectedCluster ? (
        <ConfirmMongoUserActionDialog
          key={`confirm-${confirmUserAction.mode}-${confirmUserAction.user.id}`}
          open={true}
          mode={confirmUserAction.mode}
          clusterId={selectedCluster.id}
          user={confirmUserAction.user}
          onOpenChange={(open) => {
            if (!open) setConfirmUserAction(null)
          }}
          onCompleted={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}
    </div>
  )
}
