export const HELPDESK_MIN_INTERVAL_MINUTES = 5
export const HELPDESK_MAX_INTERVAL_MINUTES = 1440
export const DEFAULT_HELPDESK_INTERVAL_MINUTES = 15
export const HELPDESK_ITOP_BASE_URL = 'https://mesadeayuda.cajalosandes.pe'

export type HelpdeskAttachment = {
  id: number
  fileName: string
  contentType: string | null
  sizeBytes: number | null
  downloadUrl: string
  previewUrl?: string
}

export type HelpdeskTicket = {
  id: number
  reference: string
  subject: string
  description: string | null
  status: string
  statusLabel: string
  requester: string | null
  organization: string | null
  team: string | null
  analyst: string | null
  reportedAt: string | null
  createdAt: string
  lastSyncedAt: string
  attachments: HelpdeskAttachment[]
}

export type HelpdeskSyncStatus = {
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
  configured: boolean
}

export type HelpdeskSyncResult = {
  created: number
  updated: number
  rejected: Array<{ row: number; reason: string }>
  syncStatus: HelpdeskSyncStatus
}

export type HelpdeskDateSort = 'date_desc' | 'date_asc'

export type HelpdeskCreatedAccessSummary = {
  id: number
  address: string
  port: number
  portEnd: number
  protocol: 'tcp' | 'udp' | 'both' | null
  ticketReference: string
}

export type HelpdeskAccessSyncResult = {
  excelsProcessed: number
  excelsSkipped: number
  rulesParsed: number
  accessesCreated: number
  createdAccesses: HelpdeskCreatedAccessSummary[]
  assignmentsCreated: number
  assignmentsUpdated: number
  unmatchedUsers: string[]
}

export type UpdateHelpdeskSyncSettingsInput = {
  autoSyncEnabled: boolean
  intervalMinutes?: number
}
