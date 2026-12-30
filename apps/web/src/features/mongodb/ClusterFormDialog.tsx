import type { MongoClusterSummary, MongoEnvironment } from '@qabase/shared'
import { useState, type FormEvent } from 'react'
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
import { errorMessage } from '@/lib/format'
import {
  requestCreateMongoCluster,
  requestUpdateMongoCluster,
} from '@/features/mongodb/api'
import { MONGO_ENVIRONMENT_OPTIONS } from '@/features/mongodb/format'

type ClusterFormDialogProps = {
  open: boolean
  cluster: MongoClusterSummary | null
  onOpenChange: (open: boolean) => void
  onSaved: (cluster: MongoClusterSummary) => void
}

export function ClusterFormDialog({
  open,
  cluster,
  onOpenChange,
  onSaved,
}: ClusterFormDialogProps) {
  const isEdit = cluster !== null
  const [name, setName] = useState(cluster?.name ?? '')
  const [environment, setEnvironment] = useState<MongoEnvironment>(
    cluster?.environment ?? 'cert',
  )
  const [description, setDescription] = useState(cluster?.description ?? '')
  const [connectionUri, setConnectionUri] = useState('')
  const [isActive, setIsActive] = useState(cluster?.isActive ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setSaving(true)

    try {
      const saved = isEdit
        ? await requestUpdateMongoCluster(cluster.id, {
            name,
            environment,
            description,
            connectionUri: connectionUri.trim() || undefined,
            isActive,
            version: cluster.version,
          })
        : await requestCreateMongoCluster({
            name,
            environment,
            description,
            connectionUri,
          })
      onSaved(saved)
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err, 'No se pudo guardar el cluster MongoDB.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? 'Editar cluster MongoDB' : 'Registrar cluster MongoDB'}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Actualiza los datos del cluster. Deja la URI vacía si no deseas cambiar las credenciales guardadas.'
              : 'La cadena administrativa se almacena cifrada en la bóveda local y nunca se expone completa en listados.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mongo-cluster-name">Nombre del cluster</Label>
              <Input
                id="mongo-cluster-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="MongoDB Cert ReplicaSet"
                required
                maxLength={120}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mongo-cluster-env">Ambiente</Label>
              <Select
                value={environment}
                onValueChange={(value) =>
                  setEnvironment(value as MongoEnvironment)
                }
              >
                <SelectTrigger id="mongo-cluster-env">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONGO_ENVIRONMENT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mongo-cluster-uri">
              {isEdit
                ? 'Nueva URI de administración (opcional)'
                : 'URI de administración (mongodb://...)'}
            </Label>
            <Input
              id="mongo-cluster-uri"
              type="password"
              autoComplete="off"
              value={connectionUri}
              onChange={(e) => setConnectionUri(e.target.value)}
              placeholder="mongodb://usuario:clave@host1:27017,host2:27017/?replicaSet=...&authSource=admin"
              required={!isEdit}
            />
            {isEdit ? (
              <p className="font-mono text-xs text-muted-foreground">
                Actual: {cluster.maskedUri}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mongo-cluster-desc">Descripción</Label>
            <Input
              id="mongo-cluster-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Servidor on-premise QA / Certificación"
              maxLength={300}
            />
          </div>

          {isEdit ? (
            <div className="flex items-center gap-2">
              <input
                id="mongo-cluster-active"
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <Label htmlFor="mongo-cluster-active">Cluster activo</Label>
            </div>
          ) : null}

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
              {saving ? 'Guardando...' : isEdit ? 'Guardar cambios' : 'Registrar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
