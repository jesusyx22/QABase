import type {
  MongoRoleAssignment,
  MongoRoleCatalogItem,
  MongoUserActionResult,
  MongoUserView,
} from '@qabase/shared'
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  requestCreateMongoUser,
  requestDropMongoUser,
  requestRotateMongoUserPassword,
  requestSuspendMongoUser,
  requestUpdateMongoUserRoles,
} from '@/features/mongodb/api'
import {
  generateSecurePassword,
  withTargetDbInUri,
} from '@/features/mongodb/format'
import { errorMessage } from '@/lib/format'

const DEFAULT_ROLES = [
  'read',
  'readWrite',
  'dbAdmin',
  'dbOwner',
  'userAdmin',
  'readAnyDatabase',
  'readWriteAnyDatabase',
  'dbAdminAnyDatabase',
  'userAdminAnyDatabase',
  'root',
]

function useCopyText() {
  const [copied, setCopied] = useState(false)
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }
  return { copied, copy }
}

function RoleAssignmentEditor({
  roles,
  onChange,
  databases,
  availableRoles,
}: {
  roles: MongoRoleAssignment[]
  onChange: (next: MongoRoleAssignment[]) => void
  databases: string[]
  availableRoles: MongoRoleCatalogItem[]
}) {
  const roleNames = useMemo(() => {
    const names = new Set(DEFAULT_ROLES)
    for (const item of availableRoles) {
      if (item.role) names.add(item.role)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
  }, [availableRoles])

  const dbOptions = useMemo(() => {
    const dbs = new Set(['admin', ...databases])
    return Array.from(dbs).sort((a, b) => a.localeCompare(b))
  }, [databases])

  const [newRole, setNewRole] = useState('read')
  const [newDb, setNewDb] = useState(dbOptions[0] ?? 'admin')
  const [customDb, setCustomDb] = useState('')

  const handleAddRole = () => {
    const db = (customDb.trim() || newDb).trim()
    if (!newRole || !db) return
    const exists = roles.some((r) => r.role === newRole && r.db === db)
    if (exists) return
    onChange([...roles, { role: newRole, db }])
    setCustomDb('')
  }

  return (
    <div className="space-y-3 border border-border bg-muted/40 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Roles asignados ({roles.length})
        </span>
      </div>

      {roles.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Sin roles asignados (usuario suspendido / sin acceso a datos).
        </p>
      ) : (
        <div className="space-y-1.5">
          {roles.map((item, idx) => (
            <div
              key={`${item.db}:${item.role}`}
              className="flex items-center justify-between border border-border bg-background px-2.5 py-1.5 text-xs"
            >
              <span className="font-mono">
                <strong className="font-semibold">{item.role}</strong> @{' '}
                {item.db}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                aria-label={`Quitar rol ${item.role} en ${item.db}`}
                onClick={() => onChange(roles.filter((_, i) => i !== idx))}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-2 pt-1 sm:grid-cols-[1fr_1fr_auto]">
        <div className="space-y-1">
          <Label htmlFor="mongo-role-select" className="text-xs">
            Rol
          </Label>
          <Select value={newRole} onValueChange={(v) => setNewRole(v ?? 'read')}>
            <SelectTrigger id="mongo-role-select" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roleNames.map((role) => (
                <SelectItem key={role} value={role}>
                  {role}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="mongo-role-db" className="text-xs">
            Base de datos
          </Label>
          <Select value={newDb} onValueChange={(v) => setNewDb(v ?? 'admin')}>
            <SelectTrigger id="mongo-role-db" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {dbOptions.map((db) => (
                <SelectItem key={db} value={db}>
                  {db}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            onClick={handleAddRole}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Agregar
          </Button>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="mongo-role-custom-db" className="text-xs">
          O escribe otra BD manualmente (opcional)
        </Label>
        <Input
          id="mongo-role-custom-db"
          value={customDb}
          onChange={(e) => setCustomDb(e.target.value)}
          placeholder="ej. nueva_bd_qa"
          className="h-8 text-xs"
        />
      </div>
    </div>
  )
}

export function CreateMongoUserDialog({
  open,
  clusterId,
  databases,
  availableRoles,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  clusterId: number
  databases: string[]
  availableRoles: MongoRoleCatalogItem[]
  onOpenChange: (open: boolean) => void
  onCreated: (result: MongoUserActionResult) => void
}) {
  const dbOptions = useMemo(
    () => Array.from(new Set(['admin', ...databases])).sort(),
    [databases],
  )
  const [username, setUsername] = useState('')
  const [authDb, setAuthDb] = useState('admin')
  const [password, setPassword] = useState(() => generateSecurePassword())
  const [roles, setRoles] = useState<MongoRoleAssignment[]>([
    { role: 'read', db: databases[0] ?? 'admin' },
  ])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [createdResult, setCreatedResult] =
    useState<MongoUserActionResult | null>(null)
  const { copied, copy } = useCopyText()

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (roles.length === 0) {
      setError('Agrega al menos un rol antes de crear el usuario.')
      return
    }
    setSaving(true)
    try {
      const result = await requestCreateMongoUser(clusterId, {
        username,
        authDb,
        password,
        roles,
      })
      setCreatedResult(result)
      onCreated(result)
    } catch (err) {
      setError(errorMessage(err, 'No se pudo crear el usuario en MongoDB.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Nuevo usuario MongoDB</DialogTitle>
          <DialogDescription>
            Crea la cuenta directamente en el servidor y obtén su cadena de
            conexión lista para compartir.
          </DialogDescription>
        </DialogHeader>

        {createdResult ? (
          <div className="space-y-4">
            <Alert>
              <AlertDescription>
                Usuario <strong>{createdResult.user.username}</strong> creado en{' '}
                <span className="font-mono">{createdResult.user.authDb}</span>.
              </AlertDescription>
            </Alert>

            <div className="space-y-1.5">
              <Label htmlFor="created-mongo-uri">
                Cadena de conexión generada
              </Label>
              <div className="flex gap-2">
                <Input
                  id="created-mongo-uri"
                  readOnly
                  value={createdResult.connectionUri}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => copy(createdResult.connectionUri)}
                >
                  {copied ? (
                    <>
                      <Check className="mr-1.5 h-4 w-4 text-[var(--success)]" />
                      Copiada
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 h-4 w-4" />
                      Copiar
                    </>
                  )}
                </Button>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-mongo-username">Usuario</Label>
                <Input
                  id="new-mongo-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="testQABase"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-mongo-authdb">
                  Base de autenticación (authSource)
                </Label>
                <Select
                  value={authDb}
                  onValueChange={(v) => setAuthDb(v ?? 'admin')}
                >
                  <SelectTrigger id="new-mongo-authdb">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {dbOptions.map((db) => (
                      <SelectItem key={db} value={db}>
                        {db}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="new-mongo-password">Contraseña</Label>
              <div className="flex gap-2">
                <Input
                  id="new-mongo-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPassword(generateSecurePassword())}
                >
                  <KeyRound className="mr-1.5 h-4 w-4" />
                  Generar
                </Button>
              </div>
            </div>

            <RoleAssignmentEditor
              roles={roles}
              onChange={setRoles}
              databases={databases}
              availableRoles={availableRoles}
            />

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Creando...' : 'Crear usuario'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function EditMongoUserRolesDialog({
  open,
  clusterId,
  user,
  databases,
  availableRoles,
  onOpenChange,
  onUpdated,
}: {
  open: boolean
  clusterId: number
  user: MongoUserView
  databases: string[]
  availableRoles: MongoRoleCatalogItem[]
  onOpenChange: (open: boolean) => void
  onUpdated: (result: MongoUserActionResult) => void
}) {
  const [roles, setRoles] = useState<MongoRoleAssignment[]>(user.roles)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const result = await requestUpdateMongoUserRoles(
        clusterId,
        user.authDb,
        user.username,
        { roles },
      )
      onUpdated(result)
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err, 'No se pudieron actualizar los roles.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            Permisos de <span className="font-mono">{user.username}</span>
          </DialogTitle>
          <DialogDescription>
            Base de autenticación:{' '}
            <span className="font-mono">{user.authDb}</span>. Agrega o quita
            roles por base de datos.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <RoleAssignmentEditor
            roles={roles}
            onChange={setRoles}
            databases={databases}
            availableRoles={availableRoles}
          />

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Guardando...' : 'Guardar permisos'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RotateMongoPasswordDialog({
  open,
  clusterId,
  user,
  onOpenChange,
  onRotated,
}: {
  open: boolean
  clusterId: number
  user: MongoUserView
  onOpenChange: (open: boolean) => void
  onRotated: (result: MongoUserActionResult) => void
}) {
  const [password, setPassword] = useState(() => generateSecurePassword())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<MongoUserActionResult | null>(null)
  const { copied, copy } = useCopyText()

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const res = await requestRotateMongoUserPassword(
        clusterId,
        user.authDb,
        user.username,
        { password },
      )
      setResult(res)
      onRotated(res)
    } catch (err) {
      setError(errorMessage(err, 'No se pudo cambiar la contraseña.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Cambiar contraseña de{' '}
            <span className="font-mono">{user.username}</span>
          </DialogTitle>
          <DialogDescription>
            La nueva contraseña se aplicará en MongoDB y quedará guardada en la
            bóveda cifrada para copiar la URI completa.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4">
            <Alert>
              <AlertDescription>
                Contraseña actualizada correctamente.
              </AlertDescription>
            </Alert>
            <div className="space-y-1.5">
              <Label htmlFor="rotated-mongo-uri">
                Nueva cadena de conexión
              </Label>
              <div className="flex gap-2">
                <Input
                  id="rotated-mongo-uri"
                  readOnly
                  value={result.connectionUri}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => copy(result.connectionUri)}
                >
                  {copied ? (
                    <>
                      <Check className="mr-1.5 h-4 w-4 text-[var(--success)]" />
                      Copiada
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 h-4 w-4" />
                      Copiar
                    </>
                  )}
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="rotate-mongo-password">Nueva contraseña</Label>
              <div className="flex gap-2">
                <Input
                  id="rotate-mongo-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPassword(generateSecurePassword())}
                >
                  <KeyRound className="mr-1.5 h-4 w-4" />
                  Generar
                </Button>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Actualizando...' : 'Actualizar contraseña'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function ConfirmMongoUserActionDialog({
  open,
  mode,
  clusterId,
  user,
  onOpenChange,
  onCompleted,
}: {
  open: boolean
  mode: 'suspend' | 'drop'
  clusterId: number
  user: MongoUserView
  onOpenChange: (open: boolean) => void
  onCompleted: () => void
}) {
  const [confirmText, setConfirmText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isDrop = mode === 'drop'
  const canConfirm = !isDrop || confirmText.trim() === user.username

  const handleConfirm = async () => {
    setError(null)
    setSubmitting(true)
    try {
      if (isDrop) {
        await requestDropMongoUser(clusterId, user.authDb, user.username)
      } else {
        await requestSuspendMongoUser(clusterId, user.authDb, user.username)
      }
      onCompleted()
      onOpenChange(false)
    } catch (err) {
      setError(
        errorMessage(
          err,
          isDrop
            ? 'No se pudo eliminar el usuario.'
            : 'No se pudo suspender el usuario.',
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isDrop ? 'Eliminar usuario de MongoDB' : 'Suspender usuario'}
          </DialogTitle>
          <DialogDescription>
            {isDrop ? (
              <>
                Se ejecutará <span className="font-mono">dropUser</span> para{' '}
                <strong>{user.username}</strong> en{' '}
                <span className="font-mono">{user.authDb}</span>. Esta acción no
                se puede deshacer.
              </>
            ) : (
              <>
                Se revocarán todos los roles de <strong>{user.username}</strong>{' '}
                (<span className="font-mono">roles: []</span>). Conservará su
                cuenta sin permisos hasta que vuelvas a asignarlos.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {isDrop ? (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-drop-username">
              Escribe <span className="font-mono">{user.username}</span> para
              confirmar
            </Label>
            <Input
              id="confirm-drop-username"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={user.username}
            />
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant={isDrop ? 'destructive' : 'default'}
            disabled={!canConfirm || submitting}
            onClick={handleConfirm}
          >
            {submitting
              ? 'Procesando...'
              : isDrop
                ? 'Eliminar usuario'
                : 'Suspender acceso'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CopyConnectionUriDialog({
  open,
  user,
  databases,
  onOpenChange,
}: {
  open: boolean
  user: MongoUserView
  databases: string[]
  onOpenChange: (open: boolean) => void
}) {
  const defaultDb =
    user.roles.find((r) => r.db !== 'admin')?.db ?? user.authDb ?? ''
  const [targetDb, setTargetDb] = useState(defaultDb)
  const { copied, copy } = useCopyText()

  const finalUri = withTargetDbInUri(user.connectionUri, targetDb)
  const dbOptions = useMemo(
    () => Array.from(new Set(['admin', ...databases])).sort(),
    [databases],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Cadena de conexión de{' '}
            <span className="font-mono">{user.username}</span>
          </DialogTitle>
          <DialogDescription>
            {user.hasStoredPassword
              ? 'La contraseña proviene de la bóveda cifrada de QABase.'
              : 'Usuario preexistente: QABase no conoce su clave anterior. Usa la plantilla o rota su contraseña.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="copy-uri-target-db">Base de datos destino</Label>
            <Select
              value={targetDb}
              onValueChange={(v) => setTargetDb(v ?? '')}
            >
              <SelectTrigger id="copy-uri-target-db">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {dbOptions.map((db) => (
                  <SelectItem key={db} value={db}>
                    {db}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="copy-uri-preview">Cadena resultante</Label>
            <div className="flex gap-2">
              <Input
                id="copy-uri-preview"
                readOnly
                value={finalUri}
                className="font-mono text-xs"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => copy(finalUri)}
              >
                {copied ? (
                  <>
                    <Check className="mr-1.5 h-4 w-4 text-[var(--success)]" />
                    Copiada
                  </>
                ) : (
                  <>
                    <Copy className="mr-1.5 h-4 w-4" />
                    Copiar
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
