import { escapeLikePattern, normalizeSearchText } from '@qabase/shared'
import type { DatabaseSync } from 'node:sqlite'

export type TicketRow = {
  id: number
  reference: string
  subject: string
  description: string | null
  status: string
  requester: string | null
  organization: string | null
  team: string | null
  analyst: string | null
  reportedAt: string | null
  createdAt: string
  lastSyncedAt: string
}

export type AttachmentRow = {
  id: number
  ticketId: number
  sourceId: string
  fileName: string
  contentType: string | null
  sizeBytes: number | null
  storagePath: string | null
}

const TICKET_COLUMNS = `
  id,
  reference,
  subject,
  description,
  status,
  requester,
  organization,
  team,
  analyst,
  reported_at AS reportedAt,
  created_at AS createdAt,
  last_imported_at AS lastSyncedAt
`

export type TicketListFilter = {
  search?: string
  status?: string
  analyst?: string
  dateFrom?: string
  dateTo?: string
  sort?: 'date_desc' | 'date_asc'
}

export function listTickets(
  db: DatabaseSync,
  filterOrSearch: string | TicketListFilter,
): TicketRow[] {
  const filter: TicketListFilter =
    typeof filterOrSearch === 'string'
      ? { search: filterOrSearch }
      : filterOrSearch

  const trimmed = normalizeSearchText((filter.search ?? '').trim())
  const pattern = `%${escapeLikePattern(trimmed)}%`
  const status = (filter.status ?? '').trim()
  const analyst = normalizeSearchText((filter.analyst ?? '').trim())
  const analystPattern = `%${escapeLikePattern(analyst)}%`
  const dateFrom = (filter.dateFrom ?? '').trim()
  const dateTo = (filter.dateTo ?? '').trim()
  const orderClause =
    filter.sort === 'date_asc'
      ? 'ORDER BY reported_at ASC, id ASC'
      : 'ORDER BY reported_at DESC, id DESC'

  return db
    .prepare(
      `SELECT ${TICKET_COLUMNS}
         FROM helpdesk_tickets
        WHERE (? = ''
          OR normalize_text(reference) LIKE ? ESCAPE '\\'
          OR normalize_text(subject) LIKE ? ESCAPE '\\'
          OR normalize_text(COALESCE(description, '')) LIKE ? ESCAPE '\\'
          OR normalize_text(COALESCE(analyst, '')) LIKE ? ESCAPE '\\')
          AND (? = '' OR status = ?)
          AND (? = '' OR normalize_text(COALESCE(analyst, '')) LIKE ? ESCAPE '\\')
          AND (? = '' OR substr(COALESCE(reported_at, ''), 1, 10) >= ?)
          AND (? = '' OR (reported_at IS NOT NULL AND substr(reported_at, 1, 10) <= ?))
        ${orderClause}`,
    )
    .all(
      trimmed === '' ? '' : pattern,
      pattern,
      pattern,
      pattern,
      pattern,
      status,
      status,
      analyst,
      analystPattern,
      dateFrom,
      dateFrom,
      dateTo,
      dateTo,
    ) as TicketRow[]
}

export function findTicketById(
  db: DatabaseSync,
  ticketId: number,
): TicketRow | null {
  return (
    (db
      .prepare(`SELECT ${TICKET_COLUMNS} FROM helpdesk_tickets WHERE id = ?`)
      .get(ticketId) as TicketRow | undefined) ?? null
  )
}

export function ticketExists(db: DatabaseSync, reference: string): boolean {
  return (
    db
      .prepare('SELECT 1 FROM helpdesk_tickets WHERE reference = ?')
      .get(reference) !== undefined
  )
}

export function upsertTicket(
  db: DatabaseSync,
  input: {
    reference: string
    subject: string
    description: string | null
    status: string
    requester: string | null
    organization: string | null
    team: string | null
    analyst: string | null
    reportedAt: string
    now: string
  },
): void {
  db.prepare(
    `INSERT INTO helpdesk_tickets
      (reference, subject, description, status, requester, organization,
       team, analyst, reported_at, created_at, last_imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (reference) DO UPDATE SET
       subject = excluded.subject,
       description = excluded.description,
       status = excluded.status,
       requester = excluded.requester,
       organization = excluded.organization,
       team = excluded.team,
       analyst = excluded.analyst,
       reported_at = excluded.reported_at,
       last_imported_at = excluded.last_imported_at`,
  ).run(
    input.reference,
    input.subject,
    input.description,
    input.status,
    input.requester,
    input.organization,
    input.team,
    input.analyst,
    input.reportedAt,
    input.now,
    input.now,
  )
}

export function listAttachments(
  db: DatabaseSync,
  ticketId: number,
): AttachmentRow[] {
  return db
    .prepare(
      `SELECT id, ticket_id AS ticketId, source_id AS sourceId,
              file_name AS fileName, content_type AS contentType,
              size_bytes AS sizeBytes, storage_path AS storagePath
         FROM helpdesk_attachments
        WHERE ticket_id = ?
        ORDER BY file_name ASC, id ASC`,
    )
    .all(ticketId) as AttachmentRow[]
}

export function listAllAttachmentsByTicketIds(
  db: DatabaseSync,
  ticketIds: readonly number[],
): Map<number, AttachmentRow[]> {
  const grouped = new Map<number, AttachmentRow[]>()
  if (ticketIds.length === 0) {
    return grouped
  }
  const placeholders = ticketIds.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT id, ticket_id AS ticketId, source_id AS sourceId,
              file_name AS fileName, content_type AS contentType,
              size_bytes AS sizeBytes, storage_path AS storagePath
         FROM helpdesk_attachments
        WHERE ticket_id IN (${placeholders})
        ORDER BY file_name ASC, id ASC`,
    )
    .all(...ticketIds) as AttachmentRow[]

  for (const row of rows) {
    const existing = grouped.get(row.ticketId)
    if (existing) {
      existing.push(row)
    } else {
      grouped.set(row.ticketId, [row])
    }
  }
  return grouped
}

export function upsertAttachment(
  db: DatabaseSync,
  input: {
    ticketId: number
    sourceId: string
    fileName: string
    contentType: string | null
    sizeBytes: number | null
    storagePath: string | null
    now: string
  },
): void {
  db.prepare(
    `INSERT INTO helpdesk_attachments
      (ticket_id, source_id, file_name, content_type, size_bytes, storage_path, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ticket_id, source_id) DO UPDATE SET
       file_name = excluded.file_name,
       content_type = excluded.content_type,
       size_bytes = excluded.size_bytes,
       storage_path = excluded.storage_path,
       imported_at = excluded.imported_at`,
  ).run(
    input.ticketId,
    input.sourceId,
    input.fileName,
    input.contentType,
    input.sizeBytes,
    input.storagePath,
    input.now,
  )
}

export function findTicketIdByReference(
  db: DatabaseSync,
  reference: string,
): number | null {
  const row = db
    .prepare('SELECT id FROM helpdesk_tickets WHERE reference = ?')
    .get(reference) as { id: number } | undefined
  return row?.id ?? null
}

export function listCachedAttachmentKeys(
  db: DatabaseSync,
): Array<{
  reference: string
  sourceId: string
  fileName: string
  storagePath: string
}> {
  return db
    .prepare(
      `SELECT t.reference AS reference,
              a.source_id AS sourceId,
              a.file_name AS fileName,
              a.storage_path AS storagePath
         FROM helpdesk_attachments a
         JOIN helpdesk_tickets t ON t.id = a.ticket_id
        WHERE a.storage_path IS NOT NULL`,
    )
    .all() as Array<{
    reference: string
    sourceId: string
    fileName: string
    storagePath: string
  }>
}

export type HelpdeskExcelCandidate = {
  attachmentId: number
  ticketReference: string
  ticketStatus: string
  reportedAt: string | null
  storagePath: string | null
}

export function listExcelAttachmentsForFirewallSync(
  db: DatabaseSync,
  options: { includeProcessed: boolean },
): HelpdeskExcelCandidate[] {
  return db
    .prepare(
      `SELECT a.id AS attachmentId,
              t.reference AS ticketReference,
              t.status AS ticketStatus,
              t.reported_at AS reportedAt,
              a.storage_path AS storagePath
         FROM helpdesk_attachments a
         JOIN helpdesk_tickets t ON t.id = a.ticket_id
         LEFT JOIN helpdesk_firewall_imports f ON f.attachment_id = a.id
        WHERE a.storage_path IS NOT NULL
          AND (
            lower(COALESCE(a.content_type, '')) LIKE '%spreadsheet%'
            OR lower(COALESCE(a.content_type, '')) LIKE '%excel%'
            OR lower(a.file_name) LIKE '%.xlsx'
          )
          AND (? = 1 OR f.attachment_id IS NULL)
        ORDER BY t.reported_at ASC, a.id ASC`,
    )
    .all(options.includeProcessed ? 1 : 0) as HelpdeskExcelCandidate[]
}

export function markFirewallAttachmentProcessed(
  db: DatabaseSync,
  input: {
    attachmentId: number
    ticketReference: string
    processedAt: string
    rulesParsed: number
    assignmentsCreated: number
    assignmentsUpdated: number
    accessesCreated: number
    unmatchedUsers: string[]
  },
): void {
  db.prepare(
    `INSERT INTO helpdesk_firewall_imports
      (attachment_id, ticket_reference, processed_at, rules_parsed,
       assignments_created, assignments_updated, accesses_created, unmatched_users_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (attachment_id) DO UPDATE SET
       ticket_reference = excluded.ticket_reference,
       processed_at = excluded.processed_at,
       rules_parsed = excluded.rules_parsed,
       assignments_created = excluded.assignments_created,
       assignments_updated = excluded.assignments_updated,
       accesses_created = excluded.accesses_created,
       unmatched_users_json = excluded.unmatched_users_json`,
  ).run(
    input.attachmentId,
    input.ticketReference,
    input.processedAt,
    input.rulesParsed,
    input.assignmentsCreated,
    input.assignmentsUpdated,
    input.accessesCreated,
    JSON.stringify(input.unmatchedUsers),
  )
}

export function findAttachmentById(
  db: DatabaseSync,
  attachmentId: number,
): AttachmentRow | null {
  return (
    (db
      .prepare(
        `SELECT id, ticket_id AS ticketId, source_id AS sourceId,
                file_name AS fileName, content_type AS contentType,
                size_bytes AS sizeBytes, storage_path AS storagePath
           FROM helpdesk_attachments WHERE id = ?`,
      )
      .get(attachmentId) as AttachmentRow | undefined) ?? null
  )
}

export type SyncStateRow = {
  status: 'never' | 'success' | 'error'
  lastStartedAt: string | null
  lastFinishedAt: string | null
  message: string | null
  createdCount: number
  updatedCount: number
  rejectedCount: number
  autoSyncEnabled: boolean
  intervalMinutes: number
  authBlocked: boolean
}

export function getSyncStateRow(db: DatabaseSync): SyncStateRow {
  const row = db
    .prepare(
      `SELECT status,
              last_started_at AS lastStartedAt,
              last_finished_at AS lastFinishedAt,
              message,
              created_count AS createdCount,
              updated_count AS updatedCount,
              rejected_count AS rejectedCount,
              auto_sync_enabled AS autoSyncEnabled,
              interval_minutes AS intervalMinutes,
              auth_blocked AS authBlocked
         FROM helpdesk_sync_state
        WHERE id = 1`,
    )
    .get() as
    | (Omit<SyncStateRow, 'autoSyncEnabled' | 'authBlocked'> & {
        autoSyncEnabled: number
        authBlocked: number
      })
    | undefined

  if (!row) {
    return {
      status: 'never',
      lastStartedAt: null,
      lastFinishedAt: null,
      message: null,
      createdCount: 0,
      updatedCount: 0,
      rejectedCount: 0,
      autoSyncEnabled: true,
      intervalMinutes: 15,
      authBlocked: false,
    }
  }

  return {
    ...row,
    autoSyncEnabled: row.autoSyncEnabled === 1,
    authBlocked: row.authBlocked === 1,
  }
}

export function markSyncStarted(db: DatabaseSync, startedAt: string): void {
  db.prepare(
    'UPDATE helpdesk_sync_state SET last_started_at = ?, message = NULL WHERE id = 1',
  ).run(startedAt)
}

export function markSyncSuccess(
  db: DatabaseSync,
  input: {
    finishedAt: string
    createdCount: number
    updatedCount: number
    rejectedCount: number
  },
): void {
  db.prepare(
    `UPDATE helpdesk_sync_state
        SET status = 'success',
            last_finished_at = ?,
            message = NULL,
            created_count = ?,
            updated_count = ?,
            rejected_count = ?,
            auth_blocked = 0
      WHERE id = 1`,
  ).run(
    input.finishedAt,
    input.createdCount,
    input.updatedCount,
    input.rejectedCount,
  )
}

export function markSyncError(
  db: DatabaseSync,
  input: {
    finishedAt: string
    message: string
    rejectedCount: number
    authBlocked?: boolean
  },
): void {
  db.prepare(
    `UPDATE helpdesk_sync_state
        SET status = 'error',
            last_finished_at = ?,
            message = ?,
            created_count = 0,
            updated_count = 0,
            rejected_count = ?,
            auth_blocked = COALESCE(?, auth_blocked)
      WHERE id = 1`,
  ).run(
    input.finishedAt,
    input.message,
    input.rejectedCount,
    input.authBlocked === undefined ? null : input.authBlocked ? 1 : 0,
  )
}

export function updateSyncSettingsRow(
  db: DatabaseSync,
  input: { autoSyncEnabled: boolean; intervalMinutes: number },
): void {
  db.prepare(
    `UPDATE helpdesk_sync_state
        SET auto_sync_enabled = ?,
            interval_minutes = ?
      WHERE id = 1`,
  ).run(input.autoSyncEnabled ? 1 : 0, input.intervalMinutes)
}
