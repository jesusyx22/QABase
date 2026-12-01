import { useEffect, useState, type ReactNode } from 'react'
import { HELPDESK_ITOP_BASE_URL } from '@qabase/shared'
import { Download, ExternalLink, Eye } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  errorMessage,
  formatBytes,
  formatDate,
  formatDateTimeUtc,
} from '@/lib/format'
import {
  requestTicket,
  type HelpdeskAttachment,
  type HelpdeskTicket,
} from './api'

type TicketDetailDialogProps = {
  ticketId: number
  onClose: () => void
}

function DetailField({
  label,
  children,
  wide = false,
}: {
  label: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className={wide ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  )
}

function isPreviewableAttachment(attachment: HelpdeskAttachment): boolean {
  const mime = (attachment.contentType ?? '').toLowerCase()
  return (
    mime.startsWith('image/') ||
    mime === 'application/pdf' ||
    mime === 'text/plain'
  )
}

function isImageAttachment(attachment: HelpdeskAttachment): boolean {
  return (attachment.contentType ?? '').toLowerCase().startsWith('image/')
}

export function TicketDetailDialog({
  ticketId,
  onClose,
}: TicketDetailDialogProps) {
  const [ticket, setTicket] = useState<HelpdeskTicket | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true

    requestTicket(ticketId)
      .then((result) => {
        if (active) {
          setTicket(result)
          setError(null)
        }
      })
      .catch((caught) => {
        if (active) {
          setError(errorMessage(caught, 'No se pudo cargar el ticket.'))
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
  }, [ticketId, reloadKey])

  const handleRetry = () => {
    setLoading(true)
    setError(null)
    setReloadKey((key) => key + 1)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {ticket ? `Requerimiento ${ticket.reference}` : 'Detalle del requerimiento'}
          </DialogTitle>
          <DialogDescription>
            Consulta de solo lectura de la copia local sincronizada.
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <Alert variant="destructive">
            <AlertTitle>No se pudo cargar el requerimiento</AlertTitle>
            <AlertDescription>
              <p>{error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={handleRetry}
              >
                Reintentar
              </Button>
            </AlertDescription>
          </Alert>
        ) : loading || !ticket ? (
          <div role="status" className="space-y-4">
            <span className="sr-only">Cargando requerimiento…</span>
            <div className="grid gap-4 sm:grid-cols-2">
              {[0, 1, 2, 3, 4, 5].map((field) => (
                <div key={field} className="space-y-2">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-4 w-40" />
                </div>
              ))}
            </div>
            <Skeleton className="h-20 w-full" />
          </div>
        ) : (
          <div className="space-y-5">
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <DetailField label="Referencia">
                <span className="font-medium">{ticket.reference}</span>
              </DetailField>
              <DetailField label="Estatus">
                <Badge variant="secondary">{ticket.statusLabel}</Badge>
              </DetailField>
              <DetailField label="Asunto" wide>
                {ticket.subject}
              </DetailField>
              <DetailField label="Reportado por">
                {ticket.requester ?? '—'}
              </DetailField>
              <DetailField label="Analista">
                {ticket.analyst ?? '—'}
              </DetailField>
              <DetailField label="Organización">
                {ticket.organization ?? '—'}
              </DetailField>
              <DetailField label="Equipo">
                {ticket.team ?? '—'}
              </DetailField>
              <DetailField label="Fecha de inicio">
                {formatDate(ticket.reportedAt?.slice(0, 10) ?? null)}
              </DetailField>
              <DetailField label="Última sincronización">
                {formatDateTimeUtc(ticket.lastSyncedAt)}
              </DetailField>
            </dl>

            <Separator />

            <section aria-labelledby="ticket-description">
              <h3
                id="ticket-description"
                className="text-sm font-medium"
              >
                Descripción
              </h3>
              <p className="mt-1.5 break-words whitespace-pre-wrap text-sm text-muted-foreground">
                {ticket.description ?? 'Sin descripción'}
              </p>
            </section>

            <section aria-labelledby="ticket-attachments">
              <h3 id="ticket-attachments" className="text-sm font-medium">
                Adjuntos ({ticket.attachments.length})
              </h3>
              {ticket.attachments.length === 0 ? (
                <p className="mt-1.5 text-sm text-muted-foreground">
                  Sin adjuntos
                </p>
              ) : (
                <ul className="mt-2 space-y-3">
                  {ticket.attachments.map((attachment) => {
                    const previewUrl =
                      attachment.previewUrl ?? `${attachment.downloadUrl}?inline=1`
                    const canPreview = isPreviewableAttachment(attachment)
                    return (
                      <li
                        key={attachment.id}
                        className="border border-border bg-muted/20 p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="break-words font-medium text-foreground">
                              {attachment.fileName}
                            </p>
                            <p className="text-xs text-muted-foreground tabular-nums">
                              {attachment.contentType ?? 'Archivo'} ·{' '}
                              {formatBytes(attachment.sizeBytes)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {canPreview ? (
                              <a
                                href={previewUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-8 items-center gap-1.5 border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                                aria-label={`Visualizar ${attachment.fileName}`}
                              >
                                <Eye className="size-3.5" aria-hidden="true" />
                                Visualizar
                              </a>
                            ) : null}
                            <a
                              href={attachment.downloadUrl}
                              download={attachment.fileName}
                              className="inline-flex h-8 items-center gap-1.5 border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                              aria-label={`Descargar ${attachment.fileName}`}
                            >
                              <Download className="size-3.5" aria-hidden="true" />
                              Descargar
                            </a>
                          </div>
                        </div>
                        {isImageAttachment(attachment) ? (
                          <div className="mt-2 border border-border bg-background p-2">
                            <img
                              src={previewUrl}
                              alt={attachment.fileName}
                              loading="lazy"
                              className="max-h-48 w-auto object-contain"
                            />
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {ticket ? (
            <a
              href={`${HELPDESK_ITOP_BASE_URL}/pages/UI.php?operation=full_text&text=${encodeURIComponent(ticket.reference)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
              Abrir en Mesa de Ayuda
            </a>
          ) : (
            <span />
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
