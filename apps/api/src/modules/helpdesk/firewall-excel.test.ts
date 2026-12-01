import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createTestDatabase } from '../../test/db'
import { listAssignmentsByPerson } from '../access-assignments/repository'
import { listAccesses } from '../accesses/repository'
import {
  parseFirewallWorkbook,
  parsePortsAndProtocol,
  parseRuleExpiry,
  PERMANENT_EXPIRY_DATE,
} from './firewall-excel'
import { syncAccessAssignmentsFromHelpdeskExcels } from './firewall-sync'
import { upsertAttachment } from './repository'
import { ingestTickets } from './sync'

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function buildXlsxZip(files: Record<string, string>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.from(content, 'utf8')
    const compressed = deflateRawSync(dataBuf)
    const crc = crc32(dataBuf)

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(dataBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)

    localParts.push(local, compressed)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(dataBuf.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)

    centralParts.push(central)
    offset += local.length + compressed.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(Object.keys(files).length, 8)
  eocd.writeUInt16LE(Object.keys(files).length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function makeFirewallXlsx(options: {
  duration: string
  areaUsuaria: string
  rows: Array<{
    originIp: string
    user: string
    destIp: string
    port: string
    app?: string
    urls?: string
  }>
  mergedUserRows?: boolean
  includeEmptySelfClosingCells?: boolean
}): Buffer {
  const strings: string[] = []
  const idxOf = (val: string) => {
    const existing = strings.indexOf(val)
    if (existing >= 0) return existing
    strings.push(val)
    return strings.length - 1
  }

  const cell = (ref: string, val: string) =>
    `<c r="${ref}" t="s"><v>${idxOf(val)}</v></c>`
  const emptyCell = (ref: string) =>
    options.includeEmptySelfClosingCells ? `<c r="${ref}" s="13"/>` : ''

  const xmlRows = [
    `<row r="2">${cell('B2', 'Area Usuaria:')}${cell('C2', options.areaUsuaria)}</row>`,
    `<row r="3">${cell('B3', 'Direccion de Flujo de Datos:')}${cell('C3', 'VPN -> SRV')}${emptyCell('D3')}${cell('E3', 'Duración de la regla:')}${cell('F3', options.duration)}</row>`,
    `<row r="4">${cell('B4', 'Direccion IP')}${cell('C4', 'Puerto')}${cell('D4', 'Usuario')}${cell('E4', 'Dirección IP')}${cell('F4', 'Puerto')}${cell('G4', 'Aplicaciones')}${cell('H4', 'URLs')}</row>`,
  ]

  options.rows.forEach((r, idx) => {
    const rowNum = 5 + idx
    const cells = [
      r.originIp ? cell(`B${rowNum}`, r.originIp) : '',
      emptyCell(`C${rowNum}`),
      r.user ? cell(`D${rowNum}`, r.user) : emptyCell(`D${rowNum}`),
      cell(`E${rowNum}`, r.destIp),
      cell(`F${rowNum}`, r.port),
      r.app ? cell(`G${rowNum}`, r.app) : '',
      r.urls ? cell(`H${rowNum}`, r.urls) : '',
    ].filter(Boolean)
    xmlRows.push(`<row r="${rowNum}">${cells.join('')}</row>`)
  })

  const mergeXml =
    options.mergedUserRows && options.rows.length > 1
      ? `<mergeCells count="1"><mergeCell ref="D5:D${4 + options.rows.length}"/></mergeCells>`
      : ''

  const sstXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings
    .map((s) => `<si><t>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></si>`)
    .join('')}</sst>`

  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows.join('')}</sheetData>${mergeXml}</worksheet>`

  return buildXlsxZip({
    'xl/sharedStrings.xml': sstXml,
    'xl/worksheets/sheet1.xml': sheetXml,
  })
}

describe('parser de Excels de firewall', () => {
  it('interpreta vigencias en todos los formatos reales y PERMANENTE como 2027-12-31', () => {
    expect(parseRuleExpiry('30/11/2026 - 31/12/2026', 2026)).toBe('2026-12-31')
    expect(parseRuleExpiry('13/11/26 - 31/12/27', 2026)).toBe('2027-12-31')
    expect(parseRuleExpiry('HASTA EL 31 DE DICIEMBRE DEL 2026', 2026)).toBe('2026-12-31')
    expect(parseRuleExpiry('06 de Marzo - 31 de Marzo', 2026)).toBe('2026-03-31')
    expect(parseRuleExpiry('PERMANENTE', 2026)).toBe(PERMANENT_EXPIRY_DATE)
  })

  it('interpreta puertos, rangos y mezcla de protocolos', () => {
    expect(parsePortsAndProtocol('[9000 - 9030]', '')).toEqual([
      { port: 9000, portEnd: 9030, protocol: null },
    ])
    expect(parsePortsAndProtocol('tcp-3389, udp-3389', '')).toEqual([
      { port: 3389, portEnd: 3389, protocol: 'both' },
    ])
    expect(parsePortsAndProtocol('8000 al 8100/tcp\n16686/tcp', '')).toEqual([
      { port: 8000, portEnd: 8100, protocol: 'tcp' },
      { port: 16686, portEnd: 16686, protocol: 'tcp' },
    ])
    expect(parsePortsAndProtocol('default', 'ssl')).toEqual([
      { port: 443, portEnd: 443, protocol: 'tcp' },
    ])
  })

  it('propaga celdas combinadas de Usuario en .xlsx y extrae todas las reglas', () => {
    const xlsx = makeFirewallXlsx({
      duration: '13/11/26 - 31/12/27',
      areaUsuaria: 'Guino Yana',
      mergedUserRows: true,
      rows: [
        {
          originIp: 'ZONA VPN',
          user: 'alezamap\nsol-mvillacorta@cajalosandes.pe',
          destIp: '100.76.0.0/15',
          port: 'tcp-27017',
          app: 'mongodb',
        },
        {
          originIp: 'ZONA VPN',
          user: '',
          destIp: '10.5.5.201',
          port: 'tcp-80, tcp-443',
          app: 'web-browsing',
        },
      ],
    })

    const rules = parseFirewallWorkbook(xlsx, 2026)
    expect(rules).toHaveLength(2)
    expect(rules[1]?.userTokens).toEqual(['alezamap', 'sol-mvillacorta'])
    expect(rules[1]?.destinations).toHaveLength(2)
  })

  it('no consume celdas adyacentes cuando hay celdas vacías autocerradas (<c .../>)', () => {
    const xlsx = makeFirewallXlsx({
      duration: '13/11/26 - 31/12/27',
      areaUsuaria: 'Guino Yana',
      includeEmptySelfClosingCells: true,
      rows: [
        {
          originIp: '10.4.24.18',
          user: 'jarratia',
          destIp: '10.5.5.201',
          port: 'tcp-443',
          app: 'ssl',
        },
      ],
    })

    const rules = parseFirewallWorkbook(xlsx, 2026)
    expect(rules).toHaveLength(1)
    expect(rules[0]?.expiresOn).toBe('2027-12-31')
    expect(rules[0]?.originIps).toEqual(['10.4.24.18'])
    expect(rules[0]?.userTokens).toEqual(['jarratia'])
    expect(rules[0]?.destinations).toEqual([
      {
        address: '10.5.5.201',
        port: 443,
        portEnd: 443,
        protocol: 'tcp',
        applications: 'ssl',
        urls: null,
      },
    ])
  })
})

describe('sincronización Mesa de Ayuda -> Accesos QA', () => {
  it('crea accesos faltantes, cruza por VPN/IP, consolida fecha máxima e ignora Area Usuaria', () => {
    const db = createTestDatabase()
    const dir = mkdtempSync(join(tmpdir(), 'qabase-fw-sync-'))
    const now = new Date('2026-12-01T15:00:00.000Z')

    ingestTickets(
      db,
      [
        {
          reference: 'R-250186',
          subject: 'Ticket antiguo por IP',
          status: 'Solucionado',
          reportedAt: '2026-01-08',
        },
        {
          reference: 'R-286851',
          subject: 'DocumentDB Nube',
          status: 'Asignado',
          reportedAt: '2026-11-13',
        },
        {
          reference: 'R-257126',
          subject: 'Permanente',
          status: 'Nuevo',
          reportedAt: '2026-03-13',
        },
      ],
      now,
    )

    const file1 = join(dir, 'f1.xlsx')
    writeFileSync(
      file1,
      makeFirewallXlsx({
        duration: '01/01/2026 - 31/03/2026',
        areaUsuaria: 'Maritza Villacorta', // Debe ignorarse
        rows: [
          {
            originIp: '10.4.24.18', // Jesús Arratia por IP fija
            user: '',
            destIp: '10.5.5.182',
            port: 'tcp-3389',
            app: 'rdp',
          },
        ],
      }),
    )

    const file2 = join(dir, 'f2.xlsx')
    writeFileSync(
      file2,
      makeFirewallXlsx({
        duration: 'PERMANENTE',
        areaUsuaria: 'Nadie',
        rows: [
          {
            originIp: 'ZONA VPN',
            user: 'jarratia\nalezamap\nsol-jojedam',
            destIp: '10.5.5.182',
            port: 'tcp-3389',
            app: 'rdp',
          },
        ],
      }),
    )

    const file3 = join(dir, 'f3.xlsx')
    writeFileSync(
      file3,
      makeFirewallXlsx({
        duration: '13/11/26 - 31/12/27',
        areaUsuaria: 'Nadie',
        rows: [
          {
            originIp: 'ZONA VPN',
            user: 'sol-mvillacorta',
            destIp: '100.76.0.0/15',
            port: 'tcp-27017',
            app: 'mongodb',
          },
        ],
      }),
    )

    upsertAttachment(db, {
      ticketId: 1,
      sourceId: 'att-1',
      fileName: 'f1.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: 1000,
      storagePath: file1,
      now: now.toISOString(),
    })
    upsertAttachment(db, {
      ticketId: 2,
      sourceId: 'att-2',
      fileName: 'f2.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: 1000,
      storagePath: file2,
      now: now.toISOString(),
    })
    upsertAttachment(db, {
      ticketId: 3,
      sourceId: 'att-3',
      fileName: 'f3.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: 1000,
      storagePath: file3,
      now: now.toISOString(),
    })

    const result = syncAccessAssignmentsFromHelpdeskExcels(db, { now })
    expect(result.excelsProcessed).toBe(3)
    expect(result.accessesCreated).toBe(2)
    expect(result.createdAccesses.map((a) => a.address)).toEqual([
      '10.5.5.182',
      '100.76.0.0/15',
    ])
    expect(result.assignmentsCreated).toBe(3) // Jesús (10.5.5.182), Aldo (10.5.5.182), Maritza (100.76.0.0/15)
    expect(result.unmatchedUsers).toEqual(['sol-jojedam'])

    // Jesús (source_id=19) debe tener la fecha máxima 2027-12-31 (no 2026-03-31)
    const jesusAssignments = listAssignmentsByPerson(db, 19)
    expect(jesusAssignments).toHaveLength(1)
    expect(jesusAssignments[0]?.expiresOn).toBe('2027-12-31')
    expect(jesusAssignments[0]?.sourceTicketReference).toBe('R-286851')

    const accesses = listAccesses(db, { q: '100.76.0.0/15', status: 'all', protocol: 'all' })
    expect(accesses).toHaveLength(1)

    // Segunda ejecución sin force no reprocesa
    const second = syncAccessAssignmentsFromHelpdeskExcels(db, { now })
    expect(second.excelsProcessed).toBe(0)

    rmSync(dir, { recursive: true, force: true })
    db.close()
  })
})
