import { useEffect, useMemo, useState } from 'react'
import { type HelpdeskDateSort } from '@qabase/shared'
import {
  ArrowDown,
  ArrowUp,
  Paperclip,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react'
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
import { errorMessage, formatDate, formatDateTimeUtc } from '@/lib/format'
import {
  requestHelpdeskSync,
  requestSyncStatus,
  requestTickets,
  requestUpdateHelpdeskSyncSettings,
  type HelpdeskSyncStatus,
  type HelpdeskTicket,
} from '@/features/helpdesk/api'
import { TicketDetailDialog } from '@/features/helpdesk/TicketDetailDialog'

const INTERVAL_OPTIONS = [
  { value: '5', label: 'Cada 5 min' },
  { value: '15', label: 'Cada 15 min' },
  { value: '30', label: 'Cada 30 min' },
  { value: '60', label: 'Cada 60 min' },
]

const SORT_OPTIONS = [
  { value: 'date_desc', label: 'Más recientes primero' },
  { value: 'date_asc', label: 'Más antiguos primero' },
]

function syncLabel(status: HelpdeskSyncStatus | null): string {
  if (!status) {
    return 'Consultando estado de sincronización…'
  }
  if (!status.configured) {
    return 'Falta configurar data/helpdesk.env para habilitar la sincronización directa.'
  }
  if (status.authBlocked) {
    return 'Auto-sync pausado tras un error de autenticación.'
  }
  if (status.status === 'never') {
    return 'Todavía no se ha sincronizado ningún requerimiento.'
  }
  if (status.status === 'error') {
    return 'La última sincronización falló.'
  }
  return 'Última sincronización completada.'
}

export function HelpdeskPage() {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [analystFilter, setAnalystFilter] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [dateSort, setDateSort] = useState<HelpdeskDateSort>('date_desc')
  const [tickets, setTickets] = useState<HelpdeskTicket[]>([])
  const [syncStatus, setSyncStatus] = useState<HelpdeskSyncStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [syncFeedback, setSyncFeedback] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [detailTicketId, setDetailTicketId] = useState<number | null>(null)

  useEffect(() => {
    let active = true

    Promise.all([requestTickets(query), requestSyncStatus()])
      .then(([ticketList, status]) => {
        if (active) {
          setTickets(ticketList)
          setSyncStatus(status)
          setError(null)
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(
            errorMessage(caught, 'No se pudo cargar la Mesa de Ayuda.'),
          )
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [query, reload])

  // Refresco silencioso para reflejar ejecuciones del auto-sync en segundo plano.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setReload((value) => value + 1)
      }
    }, 60_000)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setReload((value) => value + 1)
      }
    }

    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const statusOptions = useMemo(() => {
    const unique = new Map<string, string>()
    for (const ticket of tickets) {
      if (!unique.has(ticket.status)) {
        unique.set(ticket.status, ticket.statusLabel)
      }
    }
    return [
      { value: 'all', label: 'Todos los estatus' },
      ...Array.from(unique.entries()).map(([value, label]) => ({
        value,
        label,
      })),
    ]
  }, [tickets])

  const analystOptions = useMemo(() => {
    const unique = new Set<string>()
    for (const ticket of tickets) {
      const analyst = ticket.analyst?.trim()
      if (analyst) {
        unique.add(analyst)
      }
    }
    const sorted = Array.from(unique).sort((a, b) => a.localeCompare(b, 'es'))
    return [
      { value: 'all', label: 'Todos los analistas' },
      ...sorted.map((analyst) => ({ value: analyst, label: analyst })),
    ]
  }, [tickets])

  const filteredTickets = useMemo(() => {
    const filtered = tickets.filter((ticket) => {
      if (statusFilter !== 'all' && ticket.status !== statusFilter) {
        return false
      }
      if (analystFilter !== 'all' && (ticket.analyst ?? '') !== analystFilter) {
        return false
      }
      const dateOnly = ticket.reportedAt?.slice(0, 10) ?? ''
      if (dateFrom !== '' && (dateOnly === '' || dateOnly < dateFrom)) {
        return false
      }
      if (dateTo !== '' && (dateOnly === '' || dateOnly > dateTo)) {
        return false
      }
      return true
    })

    return [...filtered].sort((a, b) => {
      const dateA = a.reportedAt?.slice(0, 10) ?? ''
      const dateB = b.reportedAt?.slice(0, 10) ?? ''
      if (dateA !== dateB) {
        return dateSort === 'date_asc'
          ? dateA.localeCompare(dateB)
          : dateB.localeCompare(dateA)
      }
      return dateSort === 'date_asc' ? a.id - b.id : b.id - a.id
    })
  }, [tickets, statusFilter, analystFilter, dateFrom, dateTo, dateSort])

  const hasFilters =
    query.trim() !== '' ||
    statusFilter !== 'all' ||
    analystFilter !== 'all' ||
    dateFrom !== '' ||
    dateTo !== ''

  const clearFilters = () => {
    setQuery('')
    setStatusFilter('all')
    setAnalystFilter('all')
    setDateFrom('')
    setDateTo('')
    setError(null)
  }

  const handleSyncNow = async () => {
    setSyncing(true)
    setSyncFeedback(null)
    try {
      const result = await requestHelpdeskSync()
      setSyncStatus(result.syncStatus)
      setSyncFeedback({
        kind: 'success',
        text: `Sincronización completa: ${result.created} creados, ${result.updated} actualizados.`,
      })
      setReload((value) => value + 1)
    } catch (caught: unknown) {
      const message = errorMessage(
        caught,
        'No se pudo sincronizar con Mesa de Ayuda.',
      )
      setSyncFeedback({ kind: 'error', text: message })
      try {
        const latest = await requestSyncStatus()
        setSyncStatus(latest)
      } catch {
        // Conservamos el mensaje principal de error.
      }
    } finally {
      setSyncing(false)
    }
  }

  const handleToggleAutoSync = async () => {
    if (!syncStatus) return
    setSavingSettings(true)
    setSyncFeedback(null)
    try {
      const updated = await requestUpdateHelpdeskSyncSettings({
        autoSyncEnabled: !syncStatus.autoSyncEnabled,
        intervalMinutes: syncStatus.intervalMinutes,
      })
      setSyncStatus(updated)
    } catch (caught: unknown) {
      setSyncFeedback({
        kind: 'error',
        text: errorMessage(
          caught,
          'No se pudo actualizar la configuración de auto-sync.',
        ),
      })
    } finally {
      setSavingSettings(false)
    }
  }

  const handleIntervalChange = async (value: string | null) => {
    if (!syncStatus || !value) return
    const intervalMinutes = Number.parseInt(value, 10)
    if (!Number.isInteger(intervalMinutes)) return

    setSavingSettings(true)
    setSyncFeedback(null)
    try {
      const updated = await requestUpdateHelpdeskSyncSettings({
        autoSyncEnabled: syncStatus.autoSyncEnabled,
        intervalMinutes,
      })
      setSyncStatus(updated)
    } catch (caught: unknown) {
      setSyncFeedback({
        kind: 'error',
        text: errorMessage(
          caught,
          'No se pudo actualizar el intervalo de auto-sync.',
        ),
      })
    } finally {
      setSavingSettings(false)
    }
  }

  const countLabel = `${filteredTickets.length} ${
    filteredTickets.length === 1 ? 'requerimiento' : 'requerimientos'
  }`

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Mesa de Ayuda</h1>
        <p className="text-sm text-muted-foreground">
          Copia local de solo lectura con tus requerimientos (R-) reportados en
          Mesa de Ayuda y sus adjuntos.
        </p>
      </div>

      <Alert className="bg-muted/40" role="note">
        <AlertTitle>Sincronización de solo lectura</AlertTitle>
        <AlertDescription>
          QABase consulta únicamente los requerimientos (R-) reportados por ti y
          descarga sus adjuntos. Nunca crea, edita ni comenta tickets; ante un
          fallo de acceso pausa el auto-sync para proteger tu cuenta.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Sincronización</CardTitle>
          <CardDescription>{syncLabel(syncStatus)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {syncStatus?.authBlocked ? (
            <Alert variant="destructive">
              <AlertTitle>Auto-sync pausado por seguridad</AlertTitle>
              <AlertDescription>
                El último intento de acceso fue rechazado. Revisa tus
                credenciales en <code>data/helpdesk.env</code> y pulsa{' '}
                <strong>Sincronizar ahora</strong> cuando estés seguro para
                evitar el bloqueo al 5.º error.
              </AlertDescription>
            </Alert>
          ) : null}

          {syncFeedback ? (
            <Alert
              variant={syncFeedback.kind === 'error' ? 'destructive' : 'default'}
            >
              <AlertDescription>{syncFeedback.text}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <p className="text-muted-foreground">
                Última sincronización:{' '}
                <span className="text-foreground tabular-nums">
                  {formatDateTimeUtc(syncStatus?.lastFinishedAt ?? null)}
                </span>
              </p>
              {syncStatus?.status === 'success' ? (
                <p className="text-muted-foreground tabular-nums">
                  {syncStatus.createdCount} creados · {syncStatus.updatedCount}{' '}
                  actualizados · {syncStatus.rejectedCount} rechazados
                </p>
              ) : null}
              {syncStatus?.status === 'error' && syncStatus.message ? (
                <p className="text-destructive">{syncStatus.message}</p>
              ) : null}
              {syncStatus ? (
                <p className="text-xs text-muted-foreground">
                  Auto-sync:{' '}
                  {syncStatus.autoSyncEnabled && !syncStatus.authBlocked
                    ? `Activo (cada ${syncStatus.intervalMinutes} min)`
                    : 'Pausado'}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-end gap-2">
              {syncStatus ? (
                <div className="w-36 space-y-1">
                  <Label htmlFor="helpdesk-sync-interval" className="text-xs">
                    Frecuencia
                  </Label>
                  <Select
                    items={INTERVAL_OPTIONS}
                    value={String(syncStatus.intervalMinutes)}
                    onValueChange={(val) => void handleIntervalChange(val)}
                    disabled={savingSettings}
                  >
                    <SelectTrigger id="helpdesk-sync-interval" className="h-8 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {INTERVAL_OPTIONS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              {syncStatus ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleToggleAutoSync()}
                  disabled={savingSettings}
                >
                  {syncStatus.autoSyncEnabled ? (
                    <>
                      <Pause className="mr-1.5 size-3.5" aria-hidden="true" />
                      Pausar auto-sync
                    </>
                  ) : (
                    <>
                      <Play className="mr-1.5 size-3.5" aria-hidden="true" />
                      Activar auto-sync
                    </>
                  )}
                </Button>
              ) : null}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoading(true)
                  setError(null)
                  setReload((value) => value + 1)
                }}
                disabled={loading}
              >
                {loading ? 'Actualizando…' : 'Actualizar lista'}
              </Button>

              <Button
                type="button"
                size="sm"
                onClick={() => void handleSyncNow()}
                disabled={syncing || !syncStatus?.configured}
              >
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
                {syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Requerimientos</CardTitle>
          <CardDescription>
            Búsqueda y filtros locales por referencia, asunto, resumen, estatus,
            analista y fecha.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="helpdesk-search">Buscar</Label>
              <Input
                id="helpdesk-search"
                name="helpdesk-search"
                type="search"
                spellCheck={false}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setError(null)
                }}
                placeholder="Referencia, asunto, resumen o analista"
                autoComplete="off"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="helpdesk-status-filter">Estatus</Label>
              <Select
                items={statusOptions}
                value={statusFilter}
                onValueChange={(value) => {
                  if (value !== null) {
                    setStatusFilter(value)
                  }
                }}
              >
                <SelectTrigger id="helpdesk-status-filter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="helpdesk-analyst-filter">Analista</Label>
              <Select
                items={analystOptions}
                value={analystFilter}
                onValueChange={(value) => {
                  if (value !== null) {
                    setAnalystFilter(value)
                  }
                }}
              >
                <SelectTrigger id="helpdesk-analyst-filter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {analystOptions.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="helpdesk-date-from">Fecha desde</Label>
              <Input
                id="helpdesk-date-from"
                type="date"
                value={dateFrom}
                onChange={(event) => setDateFrom(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="helpdesk-date-to">Fecha hasta</Label>
              <Input
                id="helpdesk-date-to"
                type="date"
                value={dateTo}
                onChange={(event) => setDateTo(event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-full sm:w-56 space-y-1.5">
              <Label htmlFor="helpdesk-date-sort">Orden por fecha</Label>
              <Select
                items={SORT_OPTIONS}
                value={dateSort}
                onValueChange={(value) => {
                  if (value === 'date_asc' || value === 'date_desc') {
                    setDateSort(value)
                  }
                }}
              >
                <SelectTrigger id="helpdesk-date-sort" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {hasFilters ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearFilters}
              >
                Limpiar filtros
              </Button>
            ) : null}
          </div>

          {error ? (
            <Alert variant="destructive">
              <AlertTitle>No se pudo cargar la Mesa de Ayuda</AlertTitle>
              <AlertDescription>
                <p>{error}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    setLoading(true)
                    setError(null)
                    setReload((value) => value + 1)
                  }}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-9 w-full" />
              ))}
            </div>
          ) : filteredTickets.length === 0 ? (
            <div className="space-y-1 py-8 text-center">
              <p className="text-sm font-medium">
                {hasFilters
                  ? 'Sin requerimientos que coincidan con los filtros'
                  : 'Sin tickets sincronizados'}
              </p>
              <p className="text-sm text-muted-foreground">
                {hasFilters
                  ? 'Ajusta la búsqueda, analista, estatus o rango de fechas.'
                  : 'Pulsa Sincronizar ahora o espera al auto-sync para traer tus requerimientos reportados.'}
              </p>
              {hasFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={clearFilters}
                >
                  Limpiar filtros
                </Button>
              ) : null}
            </div>
          ) : (
            <Table aria-label="Requerimientos de Mesa de Ayuda">
              <TableHeader>
                <TableRow>
                  <TableHead>Referencia</TableHead>
                  <TableHead>Asunto y resumen</TableHead>
                  <TableHead>Estatus</TableHead>
                  <TableHead>Analista</TableHead>
                  <TableHead>Adjuntos</TableHead>
                  <TableHead>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-left font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      onClick={() =>
                        setDateSort((prev) =>
                          prev === 'date_desc' ? 'date_asc' : 'date_desc',
                        )
                      }
                      aria-label={`Ordenar por fecha de inicio (${
                        dateSort === 'date_desc' ? 'más recientes' : 'más antiguos'
                      })`}
                    >
                      Fecha de inicio
                      {dateSort === 'date_desc' ? (
                        <ArrowDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowUp className="size-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTickets.map((ticket) => (
                  <TableRow
                    key={ticket.id}
                    className="[content-visibility:auto] [contain-intrinsic-size:48px]"
                  >
                    <TableCell className="font-medium">
                      {ticket.reference}
                    </TableCell>
                    <TableCell className="min-w-64 max-w-md whitespace-normal break-words">
                      <p className="font-medium text-foreground">
                        {ticket.subject}
                      </p>
                      {ticket.description ? (
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {ticket.description}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{ticket.statusLabel}</Badge>
                    </TableCell>
                    <TableCell>{ticket.analyst ?? '—'}</TableCell>
                    <TableCell className="tabular-nums">
                      {ticket.attachments.length > 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs text-foreground">
                          <Paperclip className="size-3.5" aria-hidden="true" />
                          {ticket.attachments.length}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatDate(ticket.reportedAt?.slice(0, 10) ?? null)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => setDetailTicketId(ticket.id)}
                          aria-label={`Ver detalle del ticket ${ticket.reference}`}
                        >
                          Ver detalle
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {!loading ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {countLabel}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {detailTicketId !== null ? (
        <TicketDetailDialog
          ticketId={detailTicketId}
          onClose={() => setDetailTicketId(null)}
        />
      ) : null}
    </div>
  )
}
