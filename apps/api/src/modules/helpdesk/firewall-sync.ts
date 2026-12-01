import { existsSync, readFileSync } from 'node:fs'
import type {
  HelpdeskAccessSyncResult,
  HelpdeskCreatedAccessSummary,
} from '@qabase/shared'
import type { DatabaseSync } from 'node:sqlite'
import { insertAuditEvent } from '../../core/audit'
import { inTransaction } from '../../core/transaction'
import type { Actor } from '../identity/actor'
import {
  insertAccess,
  listAccesses,
  type AccessRow,
} from '../accesses/repository'
import { normalizeAddress } from '../accesses/validation'
import { listPeople } from '../personal/repository'
import {
  findAssignmentByKey,
  insertAssignment,
  updateAssignmentExpiryFromHelpdesk,
} from '../access-assignments/repository'
import { parseFirewallWorkbook } from './firewall-excel'
import {
  listExcelAttachmentsForFirewallSync,
  markFirewallAttachmentProcessed,
} from './repository'

const VALID_TICKET_STATUSES = new Set([
  'solucionado',
  'nuevo',
  'asignado',
  'resuelto',
  'cerrado',
  'new',
  'assigned',
  'resolved',
  'closed',
])

function normalizeToken(value: string): string {
  return value.trim().toLowerCase()
}

function buildAccessLookupKey(
  addressNormalized: string,
  port: number,
  portEnd: number,
): string {
  return `${addressNormalized}|${port}|${portEnd}`
}

function pickBestAccessMatch(candidates: AccessRow[]): AccessRow | null {
  if (candidates.length === 0) return null
  const active = candidates.filter((c) => c.isActive === 1)
  const pool = active.length > 0 ? active : candidates
  return (
    pool.find((c) => c.environment === 'qa') ??
    pool.find((c) => c.environment === 'unspecified') ??
    pool[0] ??
    null
  )
}

function ticketYear(reportedAt: string | null, fallbackNow: Date): number {
  if (reportedAt && /^\d{4}/.test(reportedAt)) {
    return Number.parseInt(reportedAt.slice(0, 4), 10)
  }
  return fallbackNow.getUTCFullYear()
}

export function syncAccessAssignmentsFromHelpdeskExcels(
  db: DatabaseSync,
  options: {
    now: Date
    actor?: Actor
    force?: boolean
  },
): HelpdeskAccessSyncResult {
  const candidates = listExcelAttachmentsForFirewallSync(db, {
    includeProcessed: options.force === true,
  })
  const timestamp = options.now.toISOString()

  if (candidates.length === 0) {
    return {
      excelsProcessed: 0,
      excelsSkipped: 0,
      rulesParsed: 0,
      accessesCreated: 0,
      createdAccesses: [],
      assignmentsCreated: 0,
      assignmentsUpdated: 0,
      unmatchedUsers: [],
    }
  }

  return inTransaction(db, () => {
    const people = listPeople(db, { includeInactive: false, search: '' })
    const personByVpn = new Map<string, number>()
    const personByIp = new Map<string, number>()
    for (const person of people) {
      if (person.vpnUsername) {
        for (const alias of person.vpnUsername.split(/[,\s;]+/)) {
          const clean = normalizeToken(alias)
          if (clean) personByVpn.set(clean, person.id)
        }
      }
      if (person.sourceIp) {
        personByIp.set(person.sourceIp.trim(), person.id)
      }
    }

    const existingAccesses = listAccesses(db, {
      q: '',
      status: 'all',
      protocol: 'all',
    })
    const accessesByKey = new Map<string, AccessRow[]>()
    for (const acc of existingAccesses) {
      const key = buildAccessLookupKey(
        acc.address.toLowerCase(),
        acc.port,
        acc.portEnd,
      )
      const bucket = accessesByKey.get(key)
      if (bucket) bucket.push(acc)
      else accessesByKey.set(key, [acc])
    }

    const bestAssignments = new Map<
      string,
      {
        personId: number
        accessId: number
        expiresOn: string
        ticketReference: string
      }
    >()
    const createdAccesses: HelpdeskCreatedAccessSummary[] = []
    const unmatchedUsers = new Set<string>()

    let excelsProcessed = 0
    let excelsSkipped = 0
    let rulesParsed = 0

    for (const att of candidates) {
      const normalizedStatus = att.ticketStatus.trim().toLowerCase()
      if (!VALID_TICKET_STATUSES.has(normalizedStatus)) {
        excelsSkipped += 1
        continue
      }
      if (!att.storagePath || !existsSync(att.storagePath)) {
        excelsSkipped += 1
        continue
      }

      let rules: ReturnType<typeof parseFirewallWorkbook>
      try {
        const buffer = readFileSync(att.storagePath)
        rules = parseFirewallWorkbook(
          buffer,
          ticketYear(att.reportedAt, options.now),
        )
      } catch {
        excelsSkipped += 1
        continue
      }

      excelsProcessed += 1
      rulesParsed += rules.length

      let attAccessesCreated = 0
      const attUnmatched = new Set<string>()

      for (const rule of rules) {
        const matchedPersonIds = new Set<number>()
        for (const token of rule.userTokens) {
          const id = personByVpn.get(normalizeToken(token))
          if (id !== undefined) {
            matchedPersonIds.add(id)
          } else {
            attUnmatched.add(token)
            unmatchedUsers.add(token)
          }
        }
        for (const originIp of rule.originIps) {
          const id = personByIp.get(originIp)
          if (id !== undefined) {
            matchedPersonIds.add(id)
          }
        }

        if (matchedPersonIds.size === 0) {
          continue
        }

        for (const dest of rule.destinations) {
          const addressNormalized = normalizeAddress(dest.address)
          const key = buildAccessLookupKey(
            addressNormalized,
            dest.port,
            dest.portEnd,
          )
          let access = pickBestAccessMatch(accessesByKey.get(key) ?? [])

          if (!access) {
            const newId = insertAccess(db, {
              address: dest.address,
              addressNormalized,
              port: dest.port,
              portEnd: dest.portEnd,
              environment: 'unspecified',
              protocol: dest.protocol,
              detail: null,
              applications: dest.applications,
              urls: dest.urls,
              now: timestamp,
            })
            access = {
              id: newId,
              address: dest.address,
              port: dest.port,
              portEnd: dest.portEnd,
              environment: 'unspecified',
              protocol: dest.protocol,
              detail: null,
              applications: dest.applications,
              urls: dest.urls,
              isActive: 1,
              version: 1,
              createdAt: timestamp,
              updatedAt: timestamp,
            }
            const bucket = accessesByKey.get(key)
            if (bucket) bucket.push(access)
            else accessesByKey.set(key, [access])

            attAccessesCreated += 1
            createdAccesses.push({
              id: newId,
              address: dest.address,
              port: dest.port,
              portEnd: dest.portEnd,
              protocol: dest.protocol,
              ticketReference: att.ticketReference,
            })

            insertAuditEvent(
              db,
              {
                actorAccountId: options.actor?.id ?? null,
                actorUsername: options.actor?.username ?? null,
                channel: options.actor ? 'app' : 'local',
                module: 'accesses',
                entityType: 'accesses',
                entityId: String(newId),
                action: 'access.created_from_helpdesk',
                after: {
                  address: dest.address,
                  port: dest.port,
                  portEnd: dest.portEnd,
                  protocol: dest.protocol,
                  sourceTicketReference: att.ticketReference,
                },
              },
              timestamp,
            )
          }

          for (const personId of matchedPersonIds) {
            const pairKey = `${personId}|${access.id}`
            const current = bestAssignments.get(pairKey)
            if (!current || rule.expiresOn > current.expiresOn) {
              bestAssignments.set(pairKey, {
                personId,
                accessId: access.id,
                expiresOn: rule.expiresOn,
                ticketReference: att.ticketReference,
              })
            }
          }
        }
      }

      markFirewallAttachmentProcessed(db, {
        attachmentId: att.attachmentId,
        ticketReference: att.ticketReference,
        processedAt: timestamp,
        rulesParsed: rules.length,
        assignmentsCreated: 0,
        assignmentsUpdated: 0,
        accessesCreated: attAccessesCreated,
        unmatchedUsers: Array.from(attUnmatched),
      })
    }

    let assignmentsCreated = 0
    let assignmentsUpdated = 0

    for (const candidate of bestAssignments.values()) {
      const existing = findAssignmentByKey(db, {
        personId: candidate.personId,
        accessId: candidate.accessId,
      })

      if (!existing) {
        const assignmentId = insertAssignment(db, {
          personId: candidate.personId,
          accessId: candidate.accessId,
          expiresOn: candidate.expiresOn,
          sourceTicketReference: candidate.ticketReference,
          now: timestamp,
        })
        assignmentsCreated += 1
        insertAuditEvent(
          db,
          {
            actorAccountId: options.actor?.id ?? null,
            actorUsername: options.actor?.username ?? null,
            channel: options.actor ? 'app' : 'local',
            module: 'access-assignments',
            entityType: 'access_assignments',
            entityId: String(assignmentId),
            action: 'access_assignment.synced_from_helpdesk',
            after: {
              personId: candidate.personId,
              accessId: candidate.accessId,
              expiresOn: candidate.expiresOn,
              sourceTicketReference: candidate.ticketReference,
            },
          },
          timestamp,
        )
      } else if (
        candidate.expiresOn > existing.expiresOn ||
        (candidate.expiresOn === existing.expiresOn &&
          !existing.sourceTicketReference)
      ) {
        const nextExpiry =
          candidate.expiresOn > existing.expiresOn
            ? candidate.expiresOn
            : existing.expiresOn
        const changedExpiry = nextExpiry !== existing.expiresOn
        updateAssignmentExpiryFromHelpdesk(db, {
          assignmentId: existing.id,
          expiresOn: nextExpiry,
          sourceTicketReference: candidate.ticketReference,
          now: timestamp,
        })
        if (changedExpiry) {
          assignmentsUpdated += 1
          insertAuditEvent(
            db,
            {
              actorAccountId: options.actor?.id ?? null,
              actorUsername: options.actor?.username ?? null,
              channel: options.actor ? 'app' : 'local',
              module: 'access-assignments',
              entityType: 'access_assignments',
              entityId: String(existing.id),
              action: 'access_assignment.renewed_from_helpdesk',
              before: {
                expiresOn: existing.expiresOn,
                sourceTicketReference: existing.sourceTicketReference,
              },
              after: {
                expiresOn: nextExpiry,
                sourceTicketReference: candidate.ticketReference,
              },
            },
            timestamp,
          )
        }
      }
    }

    return {
      excelsProcessed,
      excelsSkipped,
      rulesParsed,
      accessesCreated: createdAccesses.length,
      createdAccesses,
      assignmentsCreated,
      assignmentsUpdated,
      unmatchedUsers: Array.from(unmatchedUsers).sort(),
    }
  })
}
