import { isIP } from 'node:net'
import { inflateRawSync } from 'node:zlib'
import type { AccessProtocol } from '../accesses/validation'

export const PERMANENT_EXPIRY_DATE = '2027-12-31'

export type ParsedPortTarget = {
  port: number
  portEnd: number
  protocol: AccessProtocol | null
}

export type ParsedFirewallRule = {
  expiresOn: string
  userTokens: string[]
  originIps: string[]
  destinations: Array<{
    address: string
    port: number
    portEnd: number
    protocol: AccessProtocol | null
    applications: string | null
    urls: string | null
  }>
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
}

function stripDiacritics(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
}

export function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const minOffset = Math.max(0, buffer.length - 65557)
  let eocdOffset = -1
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error('El archivo adjunto no es un ZIP/.xlsx válido.')
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16)
  const entries = new Map<string, Buffer>()

  for (let i = 0; i < totalEntries; i += 1) {
    if (cdOffset + 46 > buffer.length || buffer.readUInt32LE(cdOffset) !== 0x02014b50) {
      break
    }
    const method = buffer.readUInt16LE(cdOffset + 10)
    const compressedSize = buffer.readUInt32LE(cdOffset + 20)
    const fileNameLen = buffer.readUInt16LE(cdOffset + 28)
    const extraLen = buffer.readUInt16LE(cdOffset + 30)
    const commentLen = buffer.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = buffer.readUInt32LE(cdOffset + 42)
    const name = buffer.toString('utf8', cdOffset + 46, cdOffset + 46 + fileNameLen)
    cdOffset += 46 + fileNameLen + extraLen + commentLen

    if (name.endsWith('/')) continue
    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      continue
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const rawSlice = buffer.subarray(dataStart, dataStart + compressedSize)

    if (method === 0) {
      entries.set(name, Buffer.from(rawSlice))
    } else if (method === 8) {
      entries.set(name, inflateRawSync(rawSlice))
    }
  }

  return entries
}

function colLettersToIndex(letters: string): number {
  let index = 0
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64)
  }
  return index - 1
}

function parseCellRef(ref: string): { col: number; row: number } | null {
  const match = /^([A-Z]+)(\d+)$/i.exec(ref.trim())
  if (!match) return null
  return {
    col: colLettersToIndex(match[1]!.toUpperCase()),
    row: Number.parseInt(match[2]!, 10) - 1,
  }
}

function parseSharedStrings(xml: string): string[] {
  const result: string[] = []
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi
  let siMatch: RegExpExecArray | null
  while ((siMatch = siRe.exec(xml)) !== null) {
    const body = siMatch[1] ?? ''
    const tRe = /<t\b(?:[^>"']|"[^"]*"|'[^']*')*?(?:\/>|>([\s\S]*?)<\/t>)/gi
    let tMatch: RegExpExecArray | null
    let text = ''
    while ((tMatch = tRe.exec(body)) !== null) {
      if (tMatch[1] !== undefined) {
        text += decodeXmlEntities(tMatch[1])
      }
    }
    result.push(text)
  }
  return result
}

function parseWorksheetGrid(xml: string, sharedStrings: string[]): string[][] {
  const grid = new Map<number, Map<number, string>>()
  let maxRow = 0
  let maxCol = 0

  const setCell = (r: number, c: number, val: string) => {
    if (val === '') return
    let rowMap = grid.get(r)
    if (!rowMap) {
      rowMap = new Map()
      grid.set(r, rowMap)
    }
    rowMap.set(c, val)
    if (r > maxRow) maxRow = r
    if (c > maxCol) maxCol = c
  }

  const rowRe = /<row\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/row>)/gi
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const rowAttrs = rowMatch[1] ?? ''
    const rowBody = rowMatch[2] ?? ''
    if (rowBody === '') continue
    const rowIdxAttr = /\br="(\d+)"/i.exec(rowAttrs)?.[1]
    const rowIdx = rowIdxAttr ? Number.parseInt(rowIdxAttr, 10) - 1 : 0
    const cellRe = /<c\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/c>)/gi
    let cellMatch: RegExpExecArray | null
    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] ?? ''
      const body = cellMatch[2] ?? ''
      if (body === '') continue
      const refAttr = /\br="([^"]+)"/i.exec(attrs)?.[1]
      const typeAttr = /\bt="([^"]+)"/i.exec(attrs)?.[1] ?? ''
      const parsedRef = refAttr ? parseCellRef(refAttr) : null
      const r = parsedRef?.row ?? rowIdx
      const c = parsedRef?.col ?? 0

      let value = ''
      if (typeAttr === 's') {
        const vText = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body)?.[1]
        if (vText !== undefined) {
          const idx = Number.parseInt(vText.trim(), 10)
          value = sharedStrings[idx] ?? ''
        }
      } else if (typeAttr === 'inlineStr') {
        const tRe = /<t\b(?:[^>"']|"[^"]*"|'[^']*')*?(?:\/>|>([\s\S]*?)<\/t>)/gi
        let tMatch: RegExpExecArray | null
        while ((tMatch = tRe.exec(body)) !== null) {
          if (tMatch[1] !== undefined) {
            value += decodeXmlEntities(tMatch[1])
          }
        }
      } else {
        const vText = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body)?.[1]
        if (vText !== undefined) {
          value = decodeXmlEntities(vText)
        }
      }

      const trimmed = value.trim()
      if (trimmed !== '') {
        setCell(r, c, trimmed)
      }
    }
  }

  // Propagar celdas combinadas para no perder bloques de Usuario o Destino.
  const mergeRe = /<mergeCell\b[^>]*ref="([^"]+)"/gi
  let mergeMatch: RegExpExecArray | null
  while ((mergeMatch = mergeRe.exec(xml)) !== null) {
    const parts = mergeMatch[1]!.split(':')
    if (parts.length !== 2) continue
    const start = parseCellRef(parts[0]!)
    const end = parseCellRef(parts[1]!)
    if (!start || !end) continue
    const topLeft = grid.get(start.row)?.get(start.col)
    if (!topLeft) continue
    for (let r = start.row; r <= end.row; r += 1) {
      for (let c = start.col; c <= end.col; c += 1) {
        if (!grid.get(r)?.get(c)) {
          setCell(r, c, topLeft)
        }
      }
    }
  }

  const rows: string[][] = []
  for (let r = 0; r <= maxRow; r += 1) {
    const rowMap = grid.get(r)
    if (!rowMap) continue
    const line: string[] = []
    for (let c = 0; c <= maxCol; c += 1) {
      line.push(rowMap.get(c) ?? '')
    }
    if (line.some((cell) => cell !== '')) {
      rows.push(line)
    }
  }
  return rows
}

function isRealIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseRuleExpiry(
  rawDuration: string,
  fallbackYear: number,
): string | null {
  const normalized = stripDiacritics(rawDuration).toLowerCase().trim()
  if (normalized === '') return null
  if (normalized.includes('permanente')) {
    return PERMANENT_EXPIRY_DATE
  }

  const numericDates = [...normalized.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/g)]
  if (numericDates.length > 0) {
    const last = numericDates[numericDates.length - 1]!
    const day = Number.parseInt(last[1]!, 10)
    const month = Number.parseInt(last[2]!, 10)
    let year = Number.parseInt(last[3]!, 10)
    if (year < 100) year += 2000
    return isRealIsoDate(year, month, day)
  }

  const textWithYear =
    /\b(\d{1,2})\s+de\s+([a-z]+)\s+(?:del?\s+)?(\d{4})\b/gi
  const withYearMatches = [...normalized.matchAll(textWithYear)]
  if (withYearMatches.length > 0) {
    const last = withYearMatches[withYearMatches.length - 1]!
    const day = Number.parseInt(last[1]!, 10)
    const month = SPANISH_MONTHS[last[2]!.toLowerCase()]
    const year = Number.parseInt(last[3]!, 10)
    if (month) return isRealIsoDate(year, month, day)
  }

  const textNoYear = /\b(\d{1,2})\s+de\s+([a-z]+)\b/gi
  const noYearMatches = [...normalized.matchAll(textNoYear)]
  if (noYearMatches.length > 0) {
    const last = noYearMatches[noYearMatches.length - 1]!
    const day = Number.parseInt(last[1]!, 10)
    const month = SPANISH_MONTHS[last[2]!.toLowerCase()]
    if (month) return isRealIsoDate(fallbackYear, month, day)
  }

  return null
}

function mergeProtocol(
  left: AccessProtocol | null,
  right: AccessProtocol | null,
): AccessProtocol | null {
  if (left === null) return right
  if (right === null) return left
  if (left === right) return left
  return 'both'
}

export function parsePortsAndProtocol(
  portCell: string,
  applicationsCell: string,
): ParsedPortTarget[] {
  const raw = stripDiacritics(portCell).toLowerCase().trim()
  if (raw === '') return []
  if (raw === 'default') {
    const appLower = applicationsCell.toLowerCase()
    const port = appLower.includes('ssl') || appLower.includes('https') ? 443 : 80
    return [{ port, portEnd: port, protocol: 'tcp' }]
  }

  const grouped = new Map<string, ParsedPortTarget>()
  const addTarget = (port: number, portEnd: number, protocol: AccessProtocol | null) => {
    if (port < 1 || portEnd > 65535 || portEnd < port) return
    const key = `${port}-${portEnd}`
    const existing = grouped.get(key)
    if (existing) {
      existing.protocol = mergeProtocol(existing.protocol, protocol)
    } else {
      grouped.set(key, { port, portEnd, protocol })
    }
  }

  const tokens = raw
    .split(/[\n,;]+/)
    .map((token) => token.trim())
    .filter(Boolean)

  for (const token of tokens) {
    const protocol: AccessProtocol | null = token.includes('tcp')
      ? 'tcp'
      : token.includes('udp')
        ? 'udp'
        : null

    const rangeMatch =
      /(\d{1,5})\s*(?:-|a|al|:)\s*(\d{1,5})/.exec(token)
    if (rangeMatch) {
      addTarget(
        Number.parseInt(rangeMatch[1]!, 10),
        Number.parseInt(rangeMatch[2]!, 10),
        protocol,
      )
      continue
    }

    const singleMatches = token.match(/\d{1,5}/g) ?? []
    for (const digits of singleMatches) {
      const port = Number.parseInt(digits, 10)
      addTarget(port, port, protocol)
    }
  }

  return Array.from(grouped.values())
}

function extractUserTokens(cell: string): string[] {
  const cleaned = cell.trim()
  if (cleaned === '' || cleaned === '-') return []

  const tokens: string[] = []
  for (const rawPart of cleaned.split(/[\n,;]+/)) {
    let token = rawPart.trim().toLowerCase()
    if (token === '' || token === '-') continue
    if (token.includes('@')) {
      token = token.split('@', 1)[0]!.trim()
    }
    // Corrige espacios accidentales tras prefijos como "sol- carquem" o "sol- csoncoc"
    token = token.replace(/^(sol|tic|tz)-\s+/, '$1-')
    // Si una línea combina "Nombre completo sol-usuario", extraer el último token válido
    const parts = token.split(/\s+/).filter(Boolean)
    const candidate = parts.length > 1 ? parts[parts.length - 1]! : parts[0]!
    if (candidate && candidate !== '-') {
      tokens.push(candidate)
    }
  }
  return Array.from(new Set(tokens))
}

function extractIpv4Candidates(cell: string): string[] {
  const matches = cell.match(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g) ?? []
  const valid: string[] = []
  for (const candidate of matches) {
    const ipPart = candidate.split('/', 1)[0]!
    if (isIP(ipPart) === 4 && !valid.includes(candidate)) {
      valid.push(candidate)
    }
  }
  return valid
}

function resolveDestinationAddresses(destCell: string, urlsCell: string): string[] {
  const ips = extractIpv4Candidates(destCell)
  if (ips.length > 0) return ips

  if (destCell.toUpperCase().includes('INTERNET')) {
    const domains: string[] = []
    if (urlsCell.includes('*.smartbear.com')) {
      domains.push('*.smartbear.com')
    }
    if (urlsCell.includes('services.formiik.com')) {
      domains.push('services.formiik.com')
    }
    return domains
  }

  return []
}

function normalizeCellLabel(value: string): string {
  return stripDiacritics(value).toLowerCase().replace(/\s+/g, ' ').trim()
}

export function parseFirewallWorkbook(
  buffer: Buffer,
  fallbackYear: number,
): ParsedFirewallRule[] {
  const entries = readZipEntries(buffer)
  const sharedXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? ''
  const sharedStrings = sharedXml ? parseSharedStrings(sharedXml) : []

  const sheetNames = Array.from(entries.keys())
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  const rules: ParsedFirewallRule[] = []

  for (const sheetName of sheetNames) {
    const xml = entries.get(sheetName)?.toString('utf8')
    if (!xml) continue
    const rows = parseWorksheetGrid(xml, sharedStrings)
    if (rows.length === 0) continue

    const topPreview = rows
      .slice(0, 12)
      .flat()
      .map(normalizeCellLabel)
      .join(' ')
    if (
      !topPreview.includes('duracion de la regla') &&
      !topPreview.includes('direccion de flujo')
    ) {
      continue
    }

    let rawDuration = ''
    let headerRowIndex = -1

    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r]!
      for (let c = 0; c < row.length; c += 1) {
        const label = normalizeCellLabel(row[c] ?? '')
        if (label.includes('duracion de la regla')) {
          const nextNonEmpty = row.slice(c + 1).find((v) => v.trim() !== '')
          if (nextNonEmpty) {
            rawDuration = nextNonEmpty
          }
        }
      }

      const joined = row.map(normalizeCellLabel).join(' | ')
      if (joined.includes('direccion ip') && joined.includes('puerto')) {
        headerRowIndex = r
        break
      }
    }

    if (headerRowIndex < 0) continue
    const expiresOn = parseRuleExpiry(rawDuration, fallbackYear)
    if (!expiresOn) continue

    const headerRow = rows[headerRowIndex]!
    const ipCols: number[] = []
    const portCols: number[] = []
    let userCol = -1
    let appCol = -1
    let urlCol = -1

    for (let c = 0; c < headerRow.length; c += 1) {
      const h = normalizeCellLabel(headerRow[c] ?? '')
      if (h.includes('direccion ip')) ipCols.push(c)
      else if (h.includes('puerto')) portCols.push(c)
      else if (h.includes('usuario')) userCol = c
      else if (h.includes('aplicacion')) appCol = c
      else if (h.includes('url')) urlCol = c
    }

    const originIpCol = ipCols[0] ?? -1
    const destIpCol = ipCols[1] ?? -1
    const destPortCol = portCols[1] ?? portCols[0] ?? -1
    if (destIpCol < 0 || destPortCol < 0) continue

    for (let r = headerRowIndex + 1; r < rows.length; r += 1) {
      const row = rows[r]!
      const destCell = row[destIpCol] ?? ''
      const portCell = row[destPortCol] ?? ''
      const urlsCell = urlCol >= 0 ? (row[urlCol] ?? '') : ''
      const appCell = appCol >= 0 ? (row[appCol] ?? '') : ''
      const userCell = userCol >= 0 ? (row[userCol] ?? '') : ''
      const originCell = originIpCol >= 0 ? (row[originIpCol] ?? '') : ''

      const addresses = resolveDestinationAddresses(destCell, urlsCell)
      if (addresses.length === 0) continue

      const ports = parsePortsAndProtocol(portCell, appCell)
      if (ports.length === 0) continue

      const userTokens = extractUserTokens(userCell)
      const originIps = extractIpv4Candidates(originCell)
      if (userTokens.length === 0 && originIps.length === 0) {
        continue
      }

      const destinations: ParsedFirewallRule['destinations'] = []
      for (const address of addresses) {
        for (const p of ports) {
          destinations.push({
            address,
            port: p.port,
            portEnd: p.portEnd,
            protocol: p.protocol,
            applications: appCell.trim() ? appCell.trim().slice(0, 500) : null,
            urls: urlsCell.trim() ? urlsCell.trim().slice(0, 1000) : null,
          })
        }
      }

      if (destinations.length > 0) {
        rules.push({
          expiresOn,
          userTokens,
          originIps,
          destinations,
        })
      }
    }
  }

  return rules
}
