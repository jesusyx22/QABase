import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import {
  DEFAULT_HELPDESK_INTERVAL_MINUTES,
  HELPDESK_MAX_INTERVAL_MINUTES,
  HELPDESK_MIN_INTERVAL_MINUTES,
  type HelpdeskSyncResult,
  type HelpdeskSyncStatus,
  type UpdateHelpdeskSyncSettingsInput,
} from '@qabase/shared'
import type { DatabaseSync } from 'node:sqlite'
import { insertAuditEvent } from '../../core/audit'
import type { Clock } from '../../core/clock'
import { conflict, invalidInput } from '../../core/errors'
import { inTransaction } from '../../core/transaction'
import type { Actor } from '../identity/actor'
import type { HelpdeskClientConfig } from './config'
import {
  ItopAuthError,
  createItopClient,
  type FetchedAttachment,
  type FetchedTicket,
  type ItopClient,
} from './itop-client'
import { syncAccessAssignmentsFromHelpdeskExcels } from './firewall-sync'
import {
  findTicketIdByReference,
  getSyncStateRow,
  listCachedAttachmentKeys,
  markSyncError,
  markSyncStarted,
  markSyncSuccess,
  ticketExists,
  updateSyncSettingsRow,
  upsertAttachment,
  upsertTicket,
} from './repository'

export type IngestTicket = {
  reference: string
  subject: string
  status: string
  description?: string | null
  requester?: string | null
  organization?: string | null
  team?: string | null
  analyst?: string | null
  reportedAt?: string | null
}

export type SyncStatus = HelpdeskSyncStatus

export type IngestResult = {
  created: number
  updated: number
  rejected: Array<{ row: number; reason: string }>
}

type ParsedTicket = {
  reference: string
  subject: string
  description: string | null
  status: string
  requester: string | null
  organization: string | null
  team: string | null
  analyst: string | null
  reportedAt: string
}

function optionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null
  }
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) {
    return false
  }
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  )
  return (
    date.getUTCFullYear() === Number(match[1]) &&
    date.getUTCMonth() === Number(match[2]) - 1 &&
    date.getUTCDate() === Number(match[3])
  )
}

function parseReportedAt(value: string | null | undefined, now: Date): string {
  const trimmed = value?.trim() ?? ''
  if (trimmed === '') {
    return now.toISOString()
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (!isRealDate(trimmed)) {
      throw new Error('fecha de reporte inválida.')
    }
    return `${trimmed}T00:00:00.000Z`
  }
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('fecha de reporte inválida.')
  }
  return parsed.toISOString()
}

function parseTicket(ticket: IngestTicket, now: Date): ParsedTicket {
  const reference = ticket.reference.trim()
  if (!/^R-\d+$/.test(reference)) {
    throw new Error('referencia inválida; se espera R- seguido de números.')
  }

  const subject = ticket.subject.trim()
  if (subject.length < 1 || subject.length > 200) {
    throw new Error('asunto vacío o de más de 200 caracteres.')
  }

  const status = ticket.status.trim()
  if (status === '') {
    throw new Error('estado vacío.')
  }

  const description = optionalText(ticket.description)
  if (description !== null && description.length > 5000) {
    throw new Error('descripción de más de 5000 caracteres.')
  }

  return {
    reference,
    subject,
    status,
    description,
    requester: optionalText(ticket.requester),
    organization: optionalText(ticket.organization),
    team: optionalText(ticket.team),
    analyst: optionalText(ticket.analyst),
    reportedAt: parseReportedAt(ticket.reportedAt, now),
  }
}

export function getSyncStatus(
  db: DatabaseSync,
  configured = false,
): HelpdeskSyncStatus {
  return {
    ...getSyncStateRow(db),
    configured,
  }
}

function isPlaceholderAttachmentName(fileName: string): boolean {
  return /^adjunto-\d+$/i.test(fileName.trim())
}

function safeAttachmentStoragePath(
  attachmentsDir: string,
  reference: string,
  attachment: FetchedAttachment,
): string {
  const safeRef = reference.replace(/[^A-Za-z0-9_-]/g, '_')
  const safeSource = attachment.sourceId.replace(/[^A-Za-z0-9_-]/g, '_')
  const cleaned = attachment.fileName.replace(/[^A-Za-z0-9._-]/g, '_')
  const ext = extname(cleaned)
  const safeName =
    cleaned.length <= 120
      ? cleaned
      : ext.length > 0 && ext.length <= 16
        ? `${cleaned.slice(0, 120 - ext.length)}${ext}`
        : cleaned.slice(0, 120)
  const baseDir = resolve(attachmentsDir)
  const targetDir = resolve(join(baseDir, safeRef))
  const targetFile = resolve(join(targetDir, `${safeSource}-${safeName}`))
  if (!targetFile.startsWith(`${baseDir}${sep}`)) {
    throw new Error('Ruta de adjunto inválida.')
  }
  mkdirSync(targetDir, { recursive: true })
  writeFileSync(targetFile, attachment.bytes)
  return targetFile
}

/**
 * Ingesta de solo lectura. Nunca crea tickets en el sistema institucional;
 * solo actualiza la copia local.
 */
export function ingestTickets(
  db: DatabaseSync,
  tickets: Array<IngestTicket | FetchedTicket>,
  now: Date,
  attachmentsDir?: string,
): IngestResult {
  const startedAt = now.toISOString()
  markSyncStarted(db, startedAt)

  const rejected: IngestResult['rejected'] = []
  const valid: Array<{
    parsed: ParsedTicket
    attachments: FetchedAttachment[]
  }> = []
  const seen = new Set<string>()

  for (let index = 0; index < tickets.length; index += 1) {
    try {
      const raw = tickets[index]!
      const parsed = parseTicket(raw, now)
      if (seen.has(parsed.reference)) {
        throw new Error('referencia duplicada en el lote.')
      }
      seen.add(parsed.reference)
      valid.push({
        parsed,
        attachments: 'attachments' in raw && Array.isArray(raw.attachments)
          ? raw.attachments
          : [],
      })
    } catch (error) {
      rejected.push({
        row: index + 1,
        reason: error instanceof Error ? error.message : 'ticket inválido.',
      })
    }
  }

  try {
    return inTransaction(db, () => {
      let created = 0
      let updated = 0

      for (const { parsed, attachments } of valid) {
        const existed = ticketExists(db, parsed.reference)
        upsertTicket(db, { ...parsed, now: startedAt })
        if (existed) {
          updated += 1
        } else {
          created += 1
        }

        if (attachmentsDir && attachments.length > 0) {
          const ticketId = findTicketIdByReference(db, parsed.reference)
          if (ticketId !== null) {
            for (const attachment of attachments) {
              const storagePath = safeAttachmentStoragePath(
                attachmentsDir,
                parsed.reference,
                attachment,
              )
              upsertAttachment(db, {
                ticketId,
                sourceId: attachment.sourceId,
                fileName: attachment.fileName,
                contentType: attachment.contentType,
                sizeBytes: attachment.bytes.byteLength,
                storagePath,
                now: startedAt,
              })
            }
          }
        }
      }

      markSyncSuccess(db, {
        finishedAt: startedAt,
        createdCount: created,
        updatedCount: updated,
        rejectedCount: rejected.length,
      })

      return { created, updated, rejected }
    })
  } catch (error) {
    markSyncError(db, {
      finishedAt: startedAt,
      message: error instanceof Error ? error.message : 'Error de sincronización.',
      rejectedCount: rejected.length,
    })
    throw error
  }
}

export function updateHelpdeskSyncSettings(
  db: DatabaseSync,
  actor: Actor,
  input: UpdateHelpdeskSyncSettingsInput,
  now: Date,
): HelpdeskSyncStatus {
  const before = getSyncStateRow(db)
  const interval =
    input.intervalMinutes === undefined
      ? before.intervalMinutes || DEFAULT_HELPDESK_INTERVAL_MINUTES
      : input.intervalMinutes

  if (
    !Number.isInteger(interval) ||
    interval < HELPDESK_MIN_INTERVAL_MINUTES ||
    interval > HELPDESK_MAX_INTERVAL_MINUTES
  ) {
    throw invalidInput(
      `El intervalo debe estar entre ${HELPDESK_MIN_INTERVAL_MINUTES} y ${HELPDESK_MAX_INTERVAL_MINUTES} minutos.`,
    )
  }

  return inTransaction(db, () => {
    updateSyncSettingsRow(db, {
      autoSyncEnabled: input.autoSyncEnabled,
      intervalMinutes: interval,
    })
    const after = getSyncStateRow(db)
    insertAuditEvent(
      db,
      {
        actorAccountId: actor.id,
        actorUsername: actor.username,
        channel: 'app',
        module: 'helpdesk',
        entityType: 'helpdesk_sync_state',
        entityId: '1',
        action: 'helpdesk.sync_settings_updated',
        before: {
          autoSyncEnabled: before.autoSyncEnabled,
          intervalMinutes: before.intervalMinutes,
        },
        after: {
          autoSyncEnabled: after.autoSyncEnabled,
          intervalMinutes: after.intervalMinutes,
        },
      },
      now.toISOString(),
    )
    return { ...after, configured: false }
  })
}

export type HelpdeskSyncCoordinator = {
  getStatus(): HelpdeskSyncStatus
  runSync(options: { manual: boolean; actor?: Actor }): Promise<HelpdeskSyncResult | null>
  updateSettings(
    actor: Actor,
    input: UpdateHelpdeskSyncSettingsInput,
  ): HelpdeskSyncStatus
}

export function createHelpdeskSyncCoordinator(options: {
  db: DatabaseSync
  clock: Clock
  getConfig: () => HelpdeskClientConfig
  attachmentsDir?: string
  createClient?: (config: HelpdeskClientConfig) => ItopClient
}): HelpdeskSyncCoordinator {
  const createClient = options.createClient ?? ((cfg) => createItopClient(cfg))
  let syncInFlight = false
  let cachedConfigKey = ''
  let cachedClient: ItopClient | null = null

  const getClient = (config: HelpdeskClientConfig): ItopClient => {
    const key = [
      config.url,
      config.user,
      config.password,
      config.requester,
      config.ticketsUrl,
      config.usernameField,
      config.passwordField,
      config.maxPages,
    ].join('\0')
    if (!cachedClient || cachedConfigKey !== key) {
      cachedClient = createClient(config)
      cachedConfigKey = key
    }
    return cachedClient
  }

  const getStatus = (): HelpdeskSyncStatus => {
    const config = options.getConfig()
    return getSyncStatus(options.db, config.configured)
  }

  const runSync = async ({
    manual,
    actor,
  }: {
    manual: boolean
    actor?: Actor
  }): Promise<HelpdeskSyncResult | null> => {
    const config = options.getConfig()
    if (!config.configured) {
      if (manual) {
        throw invalidInput(
          'Configura HELPDESK_USER y HELPDESK_PASSWORD en data/helpdesk.env antes de sincronizar.',
        )
      }
      return null
    }

    const currentState = getSyncStateRow(options.db)
    if (!manual && (!currentState.autoSyncEnabled || currentState.authBlocked)) {
      return null
    }

    if (syncInFlight) {
      if (manual) {
        throw conflict('Ya hay una sincronización en curso.')
      }
      return null
    }

    syncInFlight = true
    const startedAt = options.clock()
    markSyncStarted(options.db, startedAt.toISOString())

    try {
      const client = getClient(config)
      if (manual && currentState.authBlocked) {
        client.clearSession()
      }
      const knownAttachments = new Set<string>()
      const stalePlaceholderPaths = new Map<string, string>()
      for (const cached of listCachedAttachmentKeys(options.db)) {
        if (!existsSync(cached.storagePath)) continue
        const cacheKey = `${cached.reference}::${cached.sourceId}`
        if (isPlaceholderAttachmentName(cached.fileName)) {
          stalePlaceholderPaths.set(cacheKey, cached.storagePath)
          continue
        }
        knownAttachments.add(cacheKey)
      }
      const tickets = await client.fetchUserRequests({ knownAttachments })
      const finishedAt = options.clock()
      const result = ingestTickets(
        options.db,
        tickets,
        finishedAt,
        options.attachmentsDir,
      )

      if (stalePlaceholderPaths.size > 0) {
        for (const current of listCachedAttachmentKeys(options.db)) {
          const cacheKey = `${current.reference}::${current.sourceId}`
          const previousPath = stalePlaceholderPaths.get(cacheKey)
          if (
            previousPath &&
            previousPath !== current.storagePath &&
            existsSync(previousPath)
          ) {
            try {
              unlinkSync(previousPath)
            } catch {
              // Ignorar si otro proceso mantiene bloqueado el archivo anterior.
            }
          }
        }
      }

      try {
        syncAccessAssignmentsFromHelpdeskExcels(options.db, {
          now: finishedAt,
          actor,
        })
      } catch {
        // Un fallo puntual en un Excel adjunto no invalida la sincronización de tickets.
      }

      if (actor) {
        insertAuditEvent(
          options.db,
          {
            actorAccountId: actor.id,
            actorUsername: actor.username,
            channel: 'app',
            module: 'helpdesk',
            entityType: 'helpdesk_sync_state',
            entityId: '1',
            action: 'helpdesk.sync_executed',
            after: {
              created: result.created,
              updated: result.updated,
              rejected: result.rejected.length,
            },
          },
          finishedAt.toISOString(),
        )
      }

      return {
        ...result,
        syncStatus: getSyncStatus(options.db, config.configured),
      }
    } catch (error) {
      const finishedAt = options.clock()
      const message =
        error instanceof Error ? error.message : 'No se pudo sincronizar con Mesa de Ayuda.'
      const isAuthFailure = error instanceof ItopAuthError

      markSyncError(options.db, {
        finishedAt: finishedAt.toISOString(),
        message,
        rejectedCount: 0,
        authBlocked: isAuthFailure ? true : undefined,
      })

      if (manual) {
        throw conflict(message)
      }
      return null
    } finally {
      syncInFlight = false
    }
  }

  return {
    getStatus,
    runSync,
    updateSettings: (actor, input) => {
      const status = updateHelpdeskSyncSettings(
        options.db,
        actor,
        input,
        options.clock(),
      )
      return {
        ...status,
        configured: options.getConfig().configured,
      }
    },
  }
}
