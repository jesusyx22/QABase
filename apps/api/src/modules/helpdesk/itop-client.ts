import { normalizeSearchText } from '@qabase/shared'
import type { HelpdeskClientConfig } from './config'
import type { IngestTicket } from './sync'

export class ItopAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ItopAuthError'
  }
}

export class ItopFetchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ItopFetchError'
  }
}

export type FetchLike = typeof fetch

export type FetchedAttachment = {
  sourceId: string
  fileName: string
  contentType: string | null
  bytes: Uint8Array
}

export type FetchedTicket = IngestTicket & {
  attachments?: FetchedAttachment[]
}

export type FetchUserRequestsOptions = {
  knownAttachments?: ReadonlySet<string>
}

export type ItopClient = {
  fetchUserRequests(options?: FetchUserRequestsOptions): Promise<FetchedTicket[]>
  clearSession(): void
}

const REFERENCE_RE = /\bR-\d+\b/i
const DATE_ISO_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/
const DATE_DMY_RE = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/

const FIELD_ALIASES: Record<string, readonly string[]> = {
  reference: ['requerimiento', 'referencia', 'ticket', 'ref', 'nro', 'numero', 'codigo'],
  subject: ['asunto', 'titulo', 'title', 'resumen'],
  description: ['descripcion', 'description', 'detalle'],
  status: ['estatus', 'estado', 'status', 'situacion'],
  requester: ['reportado por', 'solicitante', 'caller', 'caller_id_friendlyname', 'usuario'],
  organization: ['organizacion', 'organization', 'org_id_friendlyname', 'empresa'],
  team: ['equipo', 'team', 'team_id_friendlyname', 'grupo'],
  analyst: ['analista', 'asignado', 'agent', 'agent_id_friendlyname', 'responsable'],
  reportedAt: [
    'fecha de inicio',
    'fecha de reporte',
    'fecha reporte',
    'start_date',
    'creation_date',
    'fecha',
    'creado',
  ],
}

const USERNAME_HINTS = ['user', 'usuario', 'login', 'correo', 'email', 'account']

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
}

export function stripHtml(input: string): string {
  return decodeHtmlEntities(
    input
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z0-9_:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match: RegExpExecArray | null
  while ((match = re.exec(tag)) !== null) {
    const key = match[1]?.toLowerCase()
    if (!key) continue
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[key] = decodeHtmlEntities(value)
  }
  return attrs
}

export type ParsedLoginForm = {
  action: string
  fields: Array<{ name: string; type: string; value: string; checked: boolean; hints: string }>
}

export function findLoginForm(html: string): ParsedLoginForm | null {
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi
  let formMatch: RegExpExecArray | null
  while ((formMatch = formRe.exec(html)) !== null) {
    const formAttrs = parseAttributes(formMatch[1] ?? '')
    const body = formMatch[2] ?? ''
    const fields: ParsedLoginForm['fields'] = []
    let hasPassword = false

    const fieldRe = /<(input|select|textarea)\b([^>]*)>/gi
    let fieldMatch: RegExpExecArray | null
    while ((fieldMatch = fieldRe.exec(body)) !== null) {
      const tagName = (fieldMatch[1] ?? '').toLowerCase()
      const attrs = parseAttributes(fieldMatch[2] ?? '')
      const name = attrs.name ?? ''
      if (!name) continue
      const type = (attrs.type ?? (tagName === 'input' ? 'text' : tagName)).toLowerCase()
      if (type === 'password') {
        hasPassword = true
      }
      const hints = normalizeSearchText(
        [attrs.name, attrs.id, attrs.placeholder, attrs.autocomplete]
          .filter(Boolean)
          .join(' '),
      )
      fields.push({
        name,
        type,
        value: attrs.value ?? '',
        checked: 'checked' in attrs,
        hints,
      })
    }

    if (hasPassword) {
      return {
        action: formAttrs.action ?? '',
        fields,
      }
    }
  }
  return null
}

function stripDiacritics(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
}

function normalizeHeader(value: string): string {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[:*]+$/g, '')
    .trim()
}

export function normalizeItopDate(value: string): string | null {
  const iso = DATE_ISO_RE.exec(value)
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`
  }
  const dmy = DATE_DMY_RE.exec(value)
  if (dmy) {
    const day = Number.parseInt(dmy[1]!, 10)
    const month = Number.parseInt(dmy[2]!, 10)
    const year = dmy[3]!
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return null
}

function mapColumnHeaders(headers: string[]): Record<string, number> {
  const mapping: Record<string, number> = {}
  const normalized = headers.map(normalizeHeader)
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (let idx = 0; idx < normalized.length; idx += 1) {
      const header = normalized[idx]!
      if (aliases.some((alias) => header === alias || header.includes(alias))) {
        mapping[field] = idx
        break
      }
    }
  }
  return mapping
}

function matchesRequesterFilter(
  requester: string | null,
  expectedRequester: string,
): boolean {
  if (expectedRequester.trim() === '') {
    return true
  }
  if (!requester || requester.trim() === '') {
    return false
  }
  return stripDiacritics(requester)
    .toLowerCase()
    .includes(stripDiacritics(expectedRequester).toLowerCase())
}

function buildTicketRecord(
  raw: {
    reference: string
    subject: string
    status: string
    description?: string | null
    requester?: string | null
    organization?: string | null
    team?: string | null
    analyst?: string | null
    reportedAt?: string | null
  },
  expectedRequester: string,
): IngestTicket | null {
  const refMatch = REFERENCE_RE.exec(raw.reference)
  if (!refMatch) {
    return null
  }
  const reference = refMatch[0].toUpperCase()
  const subject = raw.subject.trim()
  if (subject === '') {
    return null
  }
  const requester = raw.requester?.trim() || null
  if (!matchesRequesterFilter(requester, expectedRequester)) {
    return null
  }

  return {
    reference,
    subject: subject.slice(0, 200),
    status: (raw.status.trim() || 'desconocido').slice(0, 100),
    description: raw.description?.trim() ? raw.description.trim().slice(0, 5000) : null,
    requester: requester ? requester.slice(0, 200) : null,
    organization: raw.organization?.trim()
      ? raw.organization.trim().slice(0, 200)
      : null,
    team: raw.team?.trim() ? raw.team.trim().slice(0, 200) : null,
    analyst: raw.analyst?.trim() ? raw.analyst.trim().slice(0, 200) : null,
    reportedAt: raw.reportedAt ? normalizeItopDate(raw.reportedAt) : null,
  }
}

export function extractTicketsFromHtml(
  html: string,
  expectedRequester: string,
): IngestTicket[] {
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) ?? []
  let best: IngestTicket[] = []

  for (const tableHtml of tables) {
    const rowMatches = tableHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []
    if (rowMatches.length === 0) continue

    const parsedRows = rowMatches.map((rowHtml) => {
      const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi
      const cells: Array<{ isHeader: boolean; text: string; html: string }> = []
      let cellMatch: RegExpExecArray | null
      while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
        cells.push({
          isHeader: (cellMatch[1] ?? '').toLowerCase() === 'th',
          text: stripHtml(cellMatch[2] ?? ''),
          html: cellMatch[2] ?? '',
        })
      }
      return cells
    })

    const headerRowIndex = parsedRows.findIndex(
      (row) => row.length > 0 && row.every((cell) => cell.isHeader),
    )
    const headers =
      headerRowIndex >= 0
        ? parsedRows[headerRowIndex]!.map((cell) => cell.text)
        : (parsedRows[0] ?? []).map((cell) => cell.text)
    const dataStartIndex = headerRowIndex >= 0 ? headerRowIndex + 1 : 1
    const mapping = mapColumnHeaders(headers)

    const tickets: IngestTicket[] = []
    for (let i = dataStartIndex; i < parsedRows.length; i += 1) {
      const row = parsedRows[i]!
      if (row.length === 0) continue
      const texts = row.map((cell) => cell.text)
      const rowText = texts.join(' | ')
      const rowHtml = row.map((cell) => cell.html).join(' ')
      const refMatch = REFERENCE_RE.exec(rowText) ?? REFERENCE_RE.exec(rowHtml)
      if (!refMatch) continue

      const cell = (field: string): string => {
        const index = mapping[field]
        if (index === undefined || index >= texts.length) return ''
        return texts[index]?.trim() ?? ''
      }

      const subject =
        cell('subject') ||
        texts.find((text) => text !== '' && !REFERENCE_RE.test(text)) ||
        ''

      const ticket = buildTicketRecord(
        {
          reference: refMatch[0],
          subject,
          status: cell('status') || 'desconocido',
          description: cell('description') || null,
          requester: cell('requester') || null,
          organization: cell('organization') || null,
          team: cell('team') || null,
          analyst: cell('analyst') || null,
          reportedAt: cell('reportedAt') || rowText,
        },
        expectedRequester,
      )
      if (ticket) {
        tickets.push(ticket)
      }
    }

    if (tickets.length > best.length) {
      best = tickets
    }
  }

  return best
}

function parseCsvRows(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (text === '') return []

  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const delimiter =
    firstLine.split(';').length > firstLine.split(',').length ? ';' : ','

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i += 1
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }

  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

export type CsvAttachmentRow = {
  attachmentId: string
  itemId: string
  url: string
}

export function extractCsvAttachmentRows(csv: string): CsvAttachmentRow[] {
  const rows = parseCsvRows(csv)
  if (rows.length < 2) return []

  const headers = rows[0]!.map(normalizeHeader)
  const idIdx = headers.findIndex((h) => h === 'id' || h === 'id (clave primaria)')
  const itemIdx = headers.findIndex((h) => h === 'elemento' || h === 'item_id')
  const urlIdx = headers.findIndex(
    (h) => h === 'contenido' || h === 'contents' || h.includes('download'),
  )
  if (itemIdx < 0 || urlIdx < 0) return []

  const results: CsvAttachmentRow[] = []
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]!
    const itemId = (row[itemIdx] ?? '').trim()
    const url = (row[urlIdx] ?? '').trim()
    if (!itemId || !/^https?:\/\//i.test(url)) continue
    const rawId = idIdx >= 0 ? (row[idIdx] ?? '').trim() : ''
    const urlId = new URL(url).searchParams.get('id') ?? ''
    const attachmentId = rawId || urlId || String(results.length + 1)
    results.push({ attachmentId, itemId, url })
  }
  return results
}

function extractCsvWithObjectIds(
  csv: string,
  expectedRequester: string,
): { tickets: IngestTicket[]; refByObjectId: Map<string, string> } {
  const rows = parseCsvRows(csv)
  if (rows.length < 2) return { tickets: [], refByObjectId: new Map() }

  const headers = rows[0]!.map(normalizeHeader)
  const idIdx = headers.findIndex((h) => h === 'id' || h === 'id (clave primaria)')
  const mapping = mapColumnHeaders(rows[0]!)
  const tickets: IngestTicket[] = []
  const refByObjectId = new Map<string, string>()

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]!
    const cell = (field: string): string => {
      const idx = mapping[field]
      return idx !== undefined && idx < row.length ? row[idx]!.trim() : ''
    }
    const refCandidate = cell('reference') || row.join(' ')
    const ticket = buildTicketRecord(
      {
        reference: refCandidate,
        subject: cell('subject'),
        status: cell('status') || 'desconocido',
        description: cell('description') || null,
        requester: cell('requester') || null,
        organization: cell('organization') || null,
        team: cell('team') || null,
        analyst: cell('analyst') || null,
        reportedAt: cell('reportedAt') || null,
      },
      expectedRequester,
    )
    if (ticket) {
      tickets.push(ticket)
      const objectId = idIdx >= 0 ? (row[idIdx] ?? '').trim() : ''
      if (objectId) {
        refByObjectId.set(objectId, ticket.reference)
      }
    }
  }
  return { tickets, refByObjectId }
}

export function extractTicketsFromCsv(
  csv: string,
  expectedRequester: string,
): IngestTicket[] {
  return extractCsvWithObjectIds(csv, expectedRequester).tickets
}

function asStringField(
  record: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim()
    }
  }
  return ''
}

export function extractTicketsFromJson(
  payload: unknown,
  expectedRequester: string,
): IngestTicket[] {
  const items: Array<Record<string, unknown>> = []

  if (Array.isArray(payload)) {
    for (const item of payload) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>
        if (record.fields && typeof record.fields === 'object') {
          items.push(record.fields as Record<string, unknown>)
        } else {
          items.push(record)
        }
      }
    }
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    if (obj.objects && typeof obj.objects === 'object' && obj.objects !== null) {
      for (const entry of Object.values(obj.objects as Record<string, unknown>)) {
        if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>
          if (rec.fields && typeof rec.fields === 'object') {
            items.push(rec.fields as Record<string, unknown>)
          } else {
            items.push(rec)
          }
        }
      }
    }
  }

  const tickets: IngestTicket[] = []
  for (const fields of items) {
    const ticket = buildTicketRecord(
      {
        reference: asStringField(fields, ['ref', 'reference', 'friendlyname']),
        subject: asStringField(fields, ['title', 'subject', 'asunto']),
        status: asStringField(fields, ['status', 'estatus', 'estado']) || 'desconocido',
        description: asStringField(fields, ['description', 'descripcion']) || null,
        requester:
          asStringField(fields, ['caller_id_friendlyname', 'requester', 'solicitante']) ||
          null,
        organization:
          asStringField(fields, ['org_id_friendlyname', 'organization', 'organizacion']) ||
          null,
        team: asStringField(fields, ['team_id_friendlyname', 'team', 'equipo']) || null,
        analyst:
          asStringField(fields, ['agent_id_friendlyname', 'analyst', 'analista']) || null,
        reportedAt:
          asStringField(fields, ['start_date', 'creation_date', 'reportedAt']) || null,
      },
      expectedRequester,
    )
    if (ticket) {
      tickets.push(ticket)
    }
  }
  return tickets
}

function getSetCookies(headers: Headers): string[] {
  const extended = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof extended.getSetCookie === 'function') {
    return extended.getSetCookie()
  }
  const combined = headers.get('set-cookie')
  return combined ? combined.split(/,(?=\s*[a-zA-Z0-9_.-]+=)/) : []
}

function extractDetailLinksFromHtml(
  html: string,
  baseUrl: string,
): Map<string, string> {
  const links = new Map<string, string>()
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = anchorRe.exec(html)) !== null) {
    const attrs = parseAttributes(match[1] ?? '')
    const href = attrs.href
    if (!href) continue
    const text = stripHtml(match[2] ?? '')
    const refMatch = REFERENCE_RE.exec(text) ?? REFERENCE_RE.exec(href)
    if (!refMatch) continue
    const reference = refMatch[0].toUpperCase()
    if (!links.has(reference) && (href.includes('operation=details') || href.includes('UI.php'))) {
      links.set(reference, new URL(href, baseUrl).toString())
    }
  }
  return links
}

function sanitizeAttachmentFileName(raw: string, fallback: string): string {
  const withoutControls = Array.from(raw, (ch) => {
    const code = ch.codePointAt(0) ?? 0
    return code < 0x20 || code === 0x7f ? ' ' : ch
  }).join('')
  const cleaned = withoutControls
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  if (cleaned.length <= 160) return cleaned
  const dot = cleaned.lastIndexOf('.')
  if (dot > 0 && cleaned.length - dot <= 16) {
    const ext = cleaned.slice(dot)
    return `${cleaned.slice(0, 160 - ext.length)}${ext}`
  }
  return cleaned.slice(0, 160)
}

export function extractAttachmentNamesFromExportHtml(
  html: string,
): Map<string, string> {
  const names = new Map<string, string>()
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowRe.exec(html)) !== null) {
    const rowHtml = rowMatch[1] ?? ''
    const idMatch =
      /class=Attachment(?:&amp;|&)id=(\d+)/i.exec(rowHtml) ??
      /title=["'][^"']*?::(\d+)["']/i.exec(rowHtml)
    if (!idMatch?.[1]) continue

    const cells = Array.from(rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map(
      (cell) => cell[1] ?? '',
    )
    if (cells.length === 0) continue

    const contentCell = stripHtml(cells[cells.length - 1] ?? '')
    const withoutSize = contentCell
      .replace(
        /\s*\(\s*\d+(?:[.,]\d+)?\s*(?:B|KB|MB|GB|bytes?|octets?)(?:\s*\/[\s\S]*)?\)\s*$/i,
        '',
      )
      .trim()
    const fileName = sanitizeAttachmentFileName(withoutSize, '')
    if (fileName) {
      names.set(idMatch[1], fileName)
    }
  }
  return names
}

export function extractAttachmentLinksFromHtml(
  html: string,
  baseUrl: string,
): Array<{ sourceId: string; fileName: string; url: string }> {
  const seen = new Set<string>()
  const results: Array<{ sourceId: string; fileName: string; url: string }> = []
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = anchorRe.exec(html)) !== null) {
    const attrs = parseAttributes(match[1] ?? '')
    const href = attrs.href
    if (!href) continue
    if (
      !href.includes('ajax.document.php') &&
      !href.includes('download_document') &&
      !href.includes('class=Attachment')
    ) {
      continue
    }
    const absolute = new URL(href, baseUrl).toString()
    if (seen.has(absolute)) continue
    seen.add(absolute)

    const parsed = new URL(absolute)
    const idParam = parsed.searchParams.get('id')
    const sourceId = idParam ? `att-${idParam}` : `att-${results.length + 1}`
    const label = stripHtml(match[2] ?? '') || attrs.title || `adjunto-${results.length + 1}`
    const fileName = sanitizeAttachmentFileName(label, `adjunto-${results.length + 1}`)
    results.push({ sourceId, fileName, url: absolute })
    if (results.length >= 20) break
  }
  return results
}

function extractDescriptionFromDetailHtml(html: string): string | null {
  const patterns = [
    /<div[^>]*data-attribute-code=["']description["'][^>]*>([\s\S]*?)<\/div>/i,
    /<td[^>]*data-attribute-code=["']description["'][^>]*>([\s\S]*?)<\/td>/i,
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(html)
    if (match?.[1]) {
      const cleaned = stripHtml(match[1])
      if (cleaned !== '') {
        return cleaned.slice(0, 5000)
      }
    }
  }
  return null
}

function extractNextPageUrl(html: string, baseUrl: string): string | null {
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = anchorRe.exec(html)) !== null) {
    const attrs = parseAttributes(match[1] ?? '')
    const href = attrs.href
    if (!href) continue
    const text = normalizeSearchText(stripHtml(match[2] ?? ''))
    if (text === 'siguiente' || text === 'next' || text.includes('siguiente')) {
      return new URL(href, baseUrl).toString()
    }
  }
  return null
}

function escapeOqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export function createItopClient(
  config: HelpdeskClientConfig,
  fetchFn: FetchLike = fetch,
): ItopClient {
  const cookies = new Map<string, string>()

  const cookieHeader = (): string =>
    Array.from(cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join('; ')

  const captureCookies = (headers: Headers): void => {
    for (const rawCookie of getSetCookies(headers)) {
      const pair = rawCookie.split(';', 1)[0]?.trim()
      if (!pair) continue
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (value === '' || value === 'deleted') {
        cookies.delete(name)
      } else {
        cookies.set(name, value)
      }
    }
  }

  async function requestRawWithRedirects(
    url: string,
    init: RequestInit = {},
  ): Promise<{ url: string; status: number; contentType: string; response: Response }> {
    let currentUrl = url
    let method = init.method ?? 'GET'
    let body = init.body
    let extraHeaders = init.headers

    for (let hop = 0; hop < 8; hop += 1) {
      const headers = new Headers(extraHeaders)
      const cookie = cookieHeader()
      if (cookie !== '') {
        headers.set('Cookie', cookie)
      }
      if (!headers.has('User-Agent')) {
        headers.set('User-Agent', 'QABase-HelpdeskSync/1.0')
      }

      let response: Response
      try {
        response = await fetchFn(currentUrl, {
          method,
          headers,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(45_000),
        })
      } catch (error) {
        if (
          error instanceof Error &&
          (error.name === 'TimeoutError' || error.name === 'AbortError')
        ) {
          throw new ItopFetchError(
            'Tiempo de espera agotado al consultar Mesa de Ayuda.',
          )
        }
        throw error
      }
      captureCookies(response.headers)

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (!location) {
          throw new ItopFetchError(`Redirección sin destino desde ${currentUrl}.`)
        }
        currentUrl = new URL(location, currentUrl).toString()
        if (response.status === 301 || response.status === 302 || response.status === 303) {
          method = 'GET'
          body = undefined
          extraHeaders = undefined
        }
        continue
      }

      return {
        url: currentUrl,
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        response,
      }
    }

    throw new ItopFetchError('Demasiadas redirecciones al consultar Mesa de Ayuda.')
  }

  async function requestWithRedirects(
    url: string,
    init: RequestInit = {},
  ): Promise<{ url: string; status: number; contentType: string; body: string }> {
    const raw = await requestRawWithRedirects(url, init)
    try {
      return {
        url: raw.url,
        status: raw.status,
        contentType: raw.contentType,
        body: await raw.response.text(),
      }
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new ItopFetchError(
          'Tiempo de espera agotado al leer la respuesta de Mesa de Ayuda.',
        )
      }
      throw error
    }
  }

  async function performLogin(): Promise<{ url: string; body: string }> {
    if (!config.configured) {
      throw new ItopAuthError(
        'Configura HELPDESK_USER y HELPDESK_PASSWORD en data/helpdesk.env antes de sincronizar.',
      )
    }

    const landing = await requestWithRedirects(config.url)
    if (landing.status >= 400) {
      throw new ItopFetchError(
        `Mesa de Ayuda devolvió HTTP ${landing.status} al abrir el login.`,
      )
    }

    const form = findLoginForm(landing.body)
    if (!form) {
      // Ya podría existir una sesión válida en cookie
      if (cookies.size > 0) {
        return { url: landing.url, body: landing.body }
      }
      throw new ItopFetchError(
        'No se encontró el formulario de inicio de sesión en Mesa de Ayuda.',
      )
    }

    const params = new URLSearchParams()
    let userAssigned = false

    for (const field of form.fields) {
      if (['submit', 'button', 'image', 'reset'].includes(field.type)) {
        continue
      }
      if (field.type === 'password' || (config.passwordField && field.name === config.passwordField)) {
        params.set(field.name, config.password)
      } else if (
        (config.usernameField && field.name === config.usernameField) ||
        (!userAssigned && USERNAME_HINTS.some((hint) => field.hints.includes(hint)))
      ) {
        params.set(field.name, config.user)
        userAssigned = true
      } else if (field.type === 'checkbox' || field.type === 'radio') {
        if (field.checked) {
          params.set(field.name, field.value || 'on')
        }
      } else {
        params.set(field.name, field.value)
      }
    }

    if (!userAssigned) {
      throw new ItopFetchError(
        'No se pudo identificar el campo de usuario en el formulario de iTop.',
      )
    }

    const actionUrl = new URL(form.action || landing.url, landing.url).toString()
    const result = await requestWithRedirects(actionUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    })

    if (result.status >= 400) {
      cookies.clear()
      throw new ItopAuthError(
        `El inicio de sesión devolvió HTTP ${result.status}. Auto-sync pausado para evitar bloqueo.`,
      )
    }

    if (findLoginForm(result.body) !== null) {
      cookies.clear()
      throw new ItopAuthError(
        'Credenciales rechazadas por Mesa de Ayuda. Auto-sync pausado para evitar el bloqueo al 5.º intento.',
      )
    }

    return { url: result.url, body: result.body }
  }

  async function authenticatedGet(
    url: string,
    allowSingleRelogin: boolean,
  ): Promise<{ url: string; status: number; contentType: string; body: string }> {
    if (cookies.size === 0) {
      await performLogin()
    }

    const response = await requestWithRedirects(url)
    if (response.status === 401 || findLoginForm(response.body) !== null) {
      cookies.clear()
      if (!allowSingleRelogin) {
        throw new ItopAuthError(
          'La sesión expiró y el reintento de inicio de sesión falló. Auto-sync pausado.',
        )
      }
      await performLogin()
      const retried = await requestWithRedirects(url)
      if (retried.status === 401 || findLoginForm(retried.body) !== null) {
        cookies.clear()
        throw new ItopAuthError(
          'La sesión de Mesa de Ayuda fue rechazada tras reautenticar. Auto-sync pausado.',
        )
      }
      return retried
    }

    return response
  }

function isPlaceholderName(name: string): boolean {
  return /^adjunto-\d+$/i.test(name.trim())
}

function stripCacheParamsFromDocumentUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (!parsed.pathname.includes('ajax.document.php')) {
      return null
    }
    if (!parsed.searchParams.has('cache') && !parsed.searchParams.has('s')) {
      return null
    }
    parsed.searchParams.delete('cache')
    parsed.searchParams.delete('s')
    return parsed.toString()
  } catch {
    return null
  }
}

function extractFileNameFromDisposition(
  disposition: string | null,
  fallback: string,
): string {
  if (disposition) {
    const utf8Match = /filename\*=UTF-8''([^;\r\n]+)/i.exec(disposition)
    if (utf8Match?.[1]) {
      try {
        const decoded = decodeURIComponent(utf8Match[1].trim())
        const clean = sanitizeAttachmentFileName(decoded, '')
        if (clean) return clean
      } catch {
        // Fallback al nombre simple
      }
    }
    const simpleMatch = /filename=["']?([^"';\r\n]+)["']?/i.exec(disposition)
    if (simpleMatch?.[1]) {
      const rawSimple = simpleMatch[1].trim()
      if (!isPlaceholderName(fallback) && /[ÃÂ]/.test(rawSimple)) {
        return sanitizeAttachmentFileName(fallback, fallback)
      }
      const clean = sanitizeAttachmentFileName(rawSimple, '')
      if (clean) return clean
    }
  }
  return fallback
}

const EXPORT_USER_REQUEST_FIELDS =
  'id,ref,title,status,description,caller_id_friendlyname,org_id_friendlyname,team_id_friendlyname,agent_id_friendlyname,start_date'

  async function downloadAttachmentFromUrl(
    url: string,
    sourceId: string,
    fallbackName: string,
  ): Promise<FetchedAttachment | null> {
    try {
      let raw = await requestRawWithRedirects(url)
      if (raw.status >= 400) return null
      let contentType = raw.contentType.split(';')[0]?.trim() || null
      if (contentType === 'text/html') {
        return null
      }
      let disposition = raw.response.headers.get('content-disposition')
      if (!disposition && isPlaceholderName(fallbackName)) {
        const uncachedUrl = stripCacheParamsFromDocumentUrl(url)
        if (uncachedUrl && uncachedUrl !== url) {
          const retried = await requestRawWithRedirects(uncachedUrl)
          const retriedType = retried.contentType.split(';')[0]?.trim() || null
          if (retried.status < 400 && retriedType !== 'text/html') {
            raw = retried
            contentType = retriedType
            disposition = retried.response.headers.get('content-disposition')
          }
        }
      }
      const buffer = new Uint8Array(await raw.response.arrayBuffer())
      if (buffer.byteLength === 0 || buffer.byteLength > 15 * 1024 * 1024) {
        return null
      }
      const fileName = extractFileNameFromDisposition(disposition, fallbackName)
      return {
        sourceId,
        fileName,
        contentType,
        bytes: buffer,
      }
    } catch {
      return null
    }
  }

  async function fetchAttachmentNamesMap(
    origin: string,
    attOql: string,
  ): Promise<Map<string, string>> {
    try {
      const htmlUrl = `${origin}/webservices/export-v2.php?expression=${encodeURIComponent(attOql)}&fields=id,contents&format=html`
      const res = await authenticatedGet(htmlUrl, false)
      if (res.status >= 400) return new Map()
      return extractAttachmentNamesFromExportHtml(res.body)
    } catch {
      return new Map()
    }
  }

  async function fetchAttachmentsViaExport(
    origin: string,
    refByObjectId: Map<string, string>,
    collected: Map<string, FetchedTicket>,
    knownAttachments?: ReadonlySet<string>,
  ): Promise<void> {
    if (refByObjectId.size === 0) return

    const attOql = config.requester
      ? `SELECT Attachment AS a JOIN UserRequest AS u ON a.item_id = u.id WHERE a.item_class = 'UserRequest' AND u.caller_id_friendlyname LIKE '%${escapeOqlString(config.requester)}%'`
      : `SELECT Attachment AS a JOIN UserRequest AS u ON a.item_id = u.id WHERE a.item_class = 'UserRequest' AND u.caller_id = :current_contact_id`

    const url = `${origin}/webservices/export-v2.php?expression=${encodeURIComponent(attOql)}&fields=id,item_id,item_class,contents&format=csv`
    let res: { url: string; status: number; contentType: string; body: string }
    try {
      res = await authenticatedGet(url, false)
    } catch (error) {
      if (error instanceof ItopAuthError) {
        throw error
      }
      // Un timeout o error puntual al consultar el índice de adjuntos no debe
      // descartar los tickets ya obtenidos; los adjuntos se reintentan en el siguiente ciclo.
      return
    }
    if (res.status >= 400 || res.body.trim().startsWith('<')) {
      return
    }

    const attRows = extractCsvAttachmentRows(res.body)
    if (attRows.length === 0) return

    const hasPending = attRows.some((attRow) => {
      const ref = refByObjectId.get(attRow.itemId)
      if (!ref || !collected.has(ref)) return false
      return !knownAttachments?.has(`${ref}::att-${attRow.attachmentId}`)
    })
    if (!hasPending) return

    const namesById = await fetchAttachmentNamesMap(origin, attOql)

    for (const attRow of attRows) {
      const ref = refByObjectId.get(attRow.itemId)
      if (!ref) continue
      const ticket = collected.get(ref)
      if (!ticket) continue

      const sourceId = `att-${attRow.attachmentId}`
      if (knownAttachments?.has(`${ref}::${sourceId}`)) {
        continue
      }
      const downloaded = await downloadAttachmentFromUrl(
        attRow.url,
        sourceId,
        namesById.get(attRow.attachmentId) ?? `adjunto-${attRow.attachmentId}`,
      )
      if (!downloaded) continue
      ticket.attachments = [...(ticket.attachments ?? []), downloaded]
    }
  }

  async function enrichTicketWithDetail(
    ticket: FetchedTicket,
    detailUrl: string,
    knownAttachments?: ReadonlySet<string>,
  ): Promise<FetchedTicket> {
    try {
      const detail = await authenticatedGet(detailUrl, false)
      if (detail.status >= 400) {
        return ticket
      }
      const description = ticket.description ?? extractDescriptionFromDetailHtml(detail.body)
      const links = extractAttachmentLinksFromHtml(detail.body, detail.url)
      if (links.length === 0) {
        return { ...ticket, description }
      }

      const attachments: FetchedAttachment[] = []
      for (const link of links) {
        if (knownAttachments?.has(`${ticket.reference}::${link.sourceId}`)) {
          continue
        }
        const downloaded = await downloadAttachmentFromUrl(
          link.url,
          link.sourceId,
          link.fileName,
        )
        if (downloaded) {
          attachments.push(downloaded)
        }
      }

      return { ...ticket, description, attachments }
    } catch (error) {
      if (error instanceof ItopAuthError) {
        throw error
      }
      return ticket
    }
  }

  async function fetchUserRequests(
    options?: FetchUserRequestsOptions,
  ): Promise<FetchedTicket[]> {
    const origin = new URL(config.url).origin
    const oql = config.requester
      ? `SELECT UserRequest WHERE caller_id_friendlyname LIKE '%${escapeOqlString(config.requester)}%'`
      : 'SELECT UserRequest WHERE caller_id = :current_contact_id'

    const candidateUrls: string[] = []
    if (config.ticketsUrl) {
      candidateUrls.push(config.ticketsUrl)
    } else {
      candidateUrls.push(
        `${origin}/webservices/export-v2.php?expression=${encodeURIComponent(oql)}&fields=${encodeURIComponent(EXPORT_USER_REQUEST_FIELDS)}&format=csv`,
        `${origin}/webservices/export-v2.php?expression=${encodeURIComponent(oql)}&fields=${encodeURIComponent(EXPORT_USER_REQUEST_FIELDS)}&format=json`,
        `${origin}/pages/UI.php?operation=search&class=UserRequest`,
      )
    }

    const collected = new Map<string, FetchedTicket>()
    const detailLinks = new Map<string, string>()
    const refByObjectId = new Map<string, string>()
    let reloginAllowed = true

    for (const startUrl of candidateUrls) {
      let currentUrl: string | null = startUrl
      let candidateHadResponse = false

      for (let page = 0; page < config.maxPages && currentUrl; page += 1) {
        const res = await authenticatedGet(currentUrl, reloginAllowed)
        reloginAllowed = false

        if (res.status >= 400) {
          break
        }

        const trimmed = res.body.trim()
        const lowerType = res.contentType.toLowerCase()

        if (lowerType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed) as {
              code?: number
              message?: string
              objects?: Record<string, { key?: string; fields?: Record<string, unknown> }>
            }
            if (typeof parsed.code === 'number' && parsed.code !== 0) {
              break
            }
            if (parsed.objects && typeof parsed.objects === 'object') {
              for (const entry of Object.values(parsed.objects)) {
                const ref =
                  entry.fields && typeof entry.fields.ref === 'string'
                    ? entry.fields.ref.trim().toUpperCase()
                    : ''
                if (ref && entry.key && /^\d+$/.test(String(entry.key))) {
                  detailLinks.set(
                    ref,
                    `${origin}/pages/UI.php?operation=details&class=UserRequest&id=${entry.key}`,
                  )
                }
              }
            }
            const tickets = extractTicketsFromJson(parsed, config.requester)
            for (const ticket of tickets) {
              collected.set(ticket.reference, ticket)
            }
            candidateHadResponse = true
            break
          } catch {
            // Si no es JSON válido, continúa con CSV/HTML
          }
        }

        if (
          lowerType.includes('text/csv') ||
          (!trimmed.startsWith('<') && trimmed.includes('\n'))
        ) {
          const csvParsed = extractCsvWithObjectIds(res.body, config.requester)
          if (csvParsed.tickets.length > 0) {
            for (const ticket of csvParsed.tickets) {
              collected.set(ticket.reference, ticket)
            }
            for (const [objId, ref] of csvParsed.refByObjectId) {
              refByObjectId.set(objId, ref)
            }
            candidateHadResponse = true
            break
          }
        }

        const htmlTickets = extractTicketsFromHtml(res.body, config.requester)
        if (htmlTickets.length > 0) {
          if (!config.ticketsUrl && config.requester.trim() === '') {
            throw new ItopFetchError(
              'Define HELPDESK_REQUESTER en data/helpdesk.env con tu nombre tal como aparece en "Reportado por" para filtrar solo tus requerimientos.',
            )
          }
          for (const [ref, link] of extractDetailLinksFromHtml(res.body, res.url)) {
            detailLinks.set(ref, link)
          }
          for (const ticket of htmlTickets) {
            collected.set(ticket.reference, ticket)
          }
          candidateHadResponse = true
          currentUrl = extractNextPageUrl(res.body, res.url)
          continue
        }

        break
      }

      if (candidateHadResponse && collected.size > 0) {
        break
      }
    }

    if (refByObjectId.size > 0) {
      await fetchAttachmentsViaExport(
        origin,
        refByObjectId,
        collected,
        options?.knownAttachments,
      )
      return Array.from(collected.values())
    }

    const enriched: FetchedTicket[] = []
    for (const ticket of collected.values()) {
      const detailUrl = detailLinks.get(ticket.reference)
      if (detailUrl) {
        enriched.push(
          await enrichTicketWithDetail(
            ticket,
            detailUrl,
            options?.knownAttachments,
          ),
        )
      } else {
        enriched.push(ticket)
      }
    }

    return enriched
  }

  return {
    fetchUserRequests,
    clearSession: () => {
      cookies.clear()
    },
  }
}
