import { useState, type FormEvent } from 'react'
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
import { errorMessage } from '@/lib/format'

export type PersonFormValues = {
  name: string
  vpnUsername: string | null
  sourceIp: string | null
}

type PersonNameDialogProps = {
  mode: 'create' | 'rename'
  initialName?: string
  initialVpnUsername?: string | null
  initialSourceIp?: string | null
  onClose: () => void
  onSubmit: (values: PersonFormValues) => Promise<void>
}

export function PersonNameDialog({
  mode,
  initialName = '',
  initialVpnUsername = null,
  initialSourceIp = null,
  onClose,
  onSubmit,
}: PersonNameDialogProps) {
  const [name, setName] = useState(initialName)
  const [vpnUsername, setVpnUsername] = useState(initialVpnUsername ?? '')
  const [sourceIp, setSourceIp] = useState(initialSourceIp ?? '')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const trimmedName = name.trim()
  const normalizedVpn = vpnUsername.trim().toLowerCase() || null
  const normalizedIp = sourceIp.trim() || null
  const isValid = trimmedName.length >= 1 && trimmedName.length <= 200
  const isRename = mode === 'rename'
  const unchanged =
    isRename &&
    trimmedName === initialName &&
    normalizedVpn === (initialVpnUsername ?? null) &&
    normalizedIp === (initialSourceIp ?? null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)

    if (!isValid) {
      setError('El nombre debe tener entre 1 y 200 caracteres.')
      return
    }
    if (unchanged) {
      setError('No hay cambios para guardar.')
      return
    }

    setSubmitting(true)
    try {
      await onSubmit({
        name: trimmedName,
        vpnUsername: normalizedVpn,
        sourceIp: normalizedIp,
      })
      onClose()
    } catch (caught) {
      setError(errorMessage(caught, 'No se pudo guardar la persona.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) {
          onClose()
        }
      }}
    >
      <DialogContent>
        <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>
              {isRename ? 'Editar persona' : 'Nueva persona'}
            </DialogTitle>
            <DialogDescription>
              {isRename
                ? `Datos de catálogo y red para ${initialName}.`
                : 'La persona se crea activa en el catálogo.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="person-name">Nombre</Label>
            <Input
              id="person-name"
              name="name"
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
              autoFocus
              autoComplete="off"
              maxLength={200}
              disabled={submitting}
            />
            <p className="text-xs text-muted-foreground">
              Entre 1 y 200 caracteres. Se guarda sin espacios al inicio ni al
              final.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="person-vpn">Usuario VPN</Label>
              <Input
                id="person-vpn"
                name="vpnUsername"
                value={vpnUsername}
                onChange={(event) => {
                  setVpnUsername(event.target.value)
                  setError(null)
                }}
                placeholder="Ej. sol-mvillacorta"
                autoComplete="off"
                maxLength={100}
                disabled={submitting}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="person-ip">IP fija (sin VPN)</Label>
              <Input
                id="person-ip"
                name="sourceIp"
                value={sourceIp}
                onChange={(event) => {
                  setSourceIp(event.target.value)
                  setError(null)
                }}
                placeholder="Ej. 10.4.24.18"
                autoComplete="off"
                maxLength={45}
                disabled={submitting}
              />
            </div>
          </div>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={submitting}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={submitting || !isValid || unchanged}
            >
              {submitting
                ? 'Guardando…'
                : isRename
                  ? 'Guardar nombre'
                  : 'Crear persona'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
