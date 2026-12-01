import { createReadStream, existsSync, statSync } from 'node:fs'
import {
  HELPDESK_MAX_INTERVAL_MINUTES,
  HELPDESK_MIN_INTERVAL_MINUTES,
  type UpdateHelpdeskSyncSettingsInput,
} from '@qabase/shared'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { Clock } from '../core/clock'
import { HttpError, notFound } from '../core/errors'
import { safeEqual } from '../core/security/session'
import { SYNC_TOKEN_HEADER } from '../core/security/sync-token'
import { actorFromSession } from '../modules/identity/session-actor'
import { requirePermission } from '../plugins/auth'
import {
  attachmentDownload,
  getTicketView,
  listTicketViews,
} from '../modules/helpdesk/service'
import {
  ingestTickets,
  type HelpdeskSyncCoordinator,
  type IngestTicket,
} from '../modules/helpdesk/sync'

const ticketIdSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'integer', minimum: 1 } },
  },
} as const

const attachmentIdSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'integer', minimum: 1 } },
  },
} as const

const syncSettingsSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['autoSyncEnabled'],
    properties: {
      autoSyncEnabled: { type: 'boolean' },
      intervalMinutes: {
        type: 'integer',
        minimum: HELPDESK_MIN_INTERVAL_MINUTES,
        maximum: HELPDESK_MAX_INTERVAL_MINUTES,
      },
    },
  },
} as const

const ingestSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['tickets'],
    properties: {
      tickets: {
        type: 'array',
        maxItems: 1000,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['reference', 'subject', 'status'],
          properties: {
            reference: { type: 'string', maxLength: 40 },
            subject: { type: 'string', maxLength: 200 },
            status: { type: 'string', maxLength: 100 },
            description: { type: ['string', 'null'], maxLength: 5000 },
            requester: { type: ['string', 'null'], maxLength: 200 },
            organization: { type: ['string', 'null'], maxLength: 200 },
            team: { type: ['string', 'null'], maxLength: 200 },
            analyst: { type: ['string', 'null'], maxLength: 200 },
            reportedAt: { type: ['string', 'null'], maxLength: 40 },
          },
        },
      },
    },
  },
} as const

const SAFE_INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
])

function requireSyncToken(
  request: {
    headers: Record<string, string | string[] | undefined>
  },
  expected: string,
): void {
  const provided = request.headers[SYNC_TOKEN_HEADER]
  if (typeof provided !== 'string' || !safeEqual(provided, expected)) {
    throw new HttpError(
      'unauthenticated',
      401,
      'Token de sincronización inválido.',
    )
  }
}

export type HelpdeskRoutesOptions = {
  db: DatabaseSync
  clock: Clock
  syncToken: string
  coordinator: HelpdeskSyncCoordinator
}

export function registerHelpdeskRoutes(
  app: FastifyInstance,
  options: HelpdeskRoutesOptions,
): void {
  app.get('/api/helpdesk/tickets', async (request) => {
    requirePermission(request, 'mesa.ver')
    const query = request.query as {
      q?: string
      status?: string
      analyst?: string
      dateFrom?: string
      dateTo?: string
      sort?: string
    }
    return listTicketViews(options.db, {
      search: query.q ?? '',
      status: query.status,
      analyst: query.analyst,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      sort: query.sort === 'date_asc' ? 'date_asc' : 'date_desc',
    })
  })

  app.get('/api/helpdesk/sync-status', async (request) => {
    requirePermission(request, 'mesa.ver')
    return options.coordinator.getStatus()
  })

  app.post('/api/helpdesk/sync', async (request) => {
    const auth = requirePermission(request, 'mesa.ver')
    return options.coordinator.runSync({
      manual: true,
      actor: actorFromSession(auth),
    })
  })

  app.patch(
    '/api/helpdesk/sync-settings',
    { schema: syncSettingsSchema },
    async (request) => {
      const auth = requirePermission(request, 'mesa.ver')
      const body = request.body as UpdateHelpdeskSyncSettingsInput
      return options.coordinator.updateSettings(actorFromSession(auth), body)
    },
  )

  app.get(
    '/api/helpdesk/tickets/:id',
    { schema: ticketIdSchema },
    async (request) => {
      requirePermission(request, 'mesa.ver')
      const params = request.params as { id: number }
      return getTicketView(options.db, params.id)
    },
  )

  app.get(
    '/api/helpdesk/attachments/:id/download',
    { schema: attachmentIdSchema },
    async (request, reply) => {
      requirePermission(request, 'mesa.ver')
      const params = request.params as { id: number }
      const query = request.query as { inline?: string }
      const attachment = attachmentDownload(options.db, params.id)

      if (!attachment.storagePath || !existsSync(attachment.storagePath)) {
        throw notFound('El archivo del anexo no está disponible.')
      }

      const stats = statSync(attachment.storagePath)
      const safeRawName =
        Array.from(attachment.fileName, (ch) => {
          const code = ch.codePointAt(0) ?? 0
          return code < 0x20 || code === 0x7f ? ' ' : ch
        })
          .join('')
          .replace(/\s+/g, ' ')
          .trim() || `adjunto-${params.id}`
      const asciiFallback = safeRawName
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7e]/g, '_')
        .replace(/["\\]/g, '_')
      const utf8Encoded = encodeURIComponent(safeRawName).replace(
        /['()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
      )
      const contentType =
        attachment.contentType ?? 'application/octet-stream'
      const disposition =
        query.inline === '1' && SAFE_INLINE_TYPES.has(contentType.toLowerCase())
          ? 'inline'
          : 'attachment'

      reply
        .header('Content-Type', contentType)
        .header('Content-Length', String(stats.size))
        .header('X-Content-Type-Options', 'nosniff')
        .header(
          'Content-Disposition',
          `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`,
        )

      return reply.send(createReadStream(attachment.storagePath))
    },
  )

  // Ingesta de solo lectura para agentes externos. No crea tickets remotos.
  app.post(
    '/api/helpdesk/ingest',
    { schema: ingestSchema },
    async (request) => {
      requireSyncToken(request, options.syncToken)
      const body = request.body as { tickets: IngestTicket[] }
      return ingestTickets(options.db, body.tickets, options.clock())
    },
  )
}
