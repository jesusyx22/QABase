import type {
  HelpdeskAttachment,
  HelpdeskSyncResult,
  HelpdeskSyncStatus,
  HelpdeskTicket,
  UpdateHelpdeskSyncSettingsInput,
} from '@qabase/shared'
import { apiFetch } from '@/lib/api'

export type {
  HelpdeskAttachment,
  HelpdeskSyncResult,
  HelpdeskSyncStatus,
  HelpdeskTicket,
  UpdateHelpdeskSyncSettingsInput,
}

export function requestTickets(search: string): Promise<HelpdeskTicket[]> {
  const params = new URLSearchParams()
  const trimmed = search.trim()
  if (trimmed !== '') {
    params.set('q', trimmed)
  }

  const query = params.toString()
  return apiFetch<HelpdeskTicket[]>(
    `/api/helpdesk/tickets${query === '' ? '' : `?${query}`}`,
  )
}

export function requestTicket(ticketId: number): Promise<HelpdeskTicket> {
  return apiFetch<HelpdeskTicket>(`/api/helpdesk/tickets/${ticketId}`)
}

export function requestSyncStatus(): Promise<HelpdeskSyncStatus> {
  return apiFetch<HelpdeskSyncStatus>('/api/helpdesk/sync-status')
}

export function requestHelpdeskSync(): Promise<HelpdeskSyncResult> {
  return apiFetch<HelpdeskSyncResult>('/api/helpdesk/sync', {
    method: 'POST',
  })
}

export function requestUpdateHelpdeskSyncSettings(
  input: UpdateHelpdeskSyncSettingsInput,
): Promise<HelpdeskSyncStatus> {
  return apiFetch<HelpdeskSyncStatus>('/api/helpdesk/sync-settings', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}
