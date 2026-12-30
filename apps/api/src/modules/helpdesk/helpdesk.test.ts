import { describe, expect, it } from 'vitest'
import { createTestDatabase } from '../../test/db'
import {
  attachmentDownload,
  getTicketView,
  listTicketViews,
  statusLabel,
} from './service'
import { getSyncStatus, ingestTickets, type IngestTicket } from './sync'

const now = new Date('2026-10-18T12:00:00.000Z')

function ticket(overrides: Partial<IngestTicket> = {}): IngestTicket {
  return {
    reference: 'R-100',
    subject: 'Primer ticket',
    status: 'new',
    description: 'Detalle',
    requester: 'Jesus Arratia',
    organization: 'HelpDesk_TI',
    team: 'Tecnologias',
    analyst: 'JORGE PACOMPIA',
    reportedAt: '2026-10-01',
    ...overrides,
  }
}

describe('ingesta desde el agente local', () => {
  it('crea tickets, traduce estados conocidos y ordena por fecha', () => {
    const db = createTestDatabase()
    const result = ingestTickets(
      db,
      [
        ticket(),
        ticket({
          reference: 'R-101',
          subject: 'Segundo ticket',
          status: 'assigned',
          reportedAt: '2026-10-02',
        }),
      ],
      now,
    )

    expect(result).toEqual({ created: 2, updated: 0, rejected: [] })

    const tickets = listTicketViews(db, '')
    expect(tickets.map((item) => item.reference)).toEqual(['R-101', 'R-100'])
    expect(tickets[0]?.statusLabel).toBe('Asignado')
    expect(tickets[0]?.lastSyncedAt).toBe(now.toISOString())

    db.close()
  })

  it('es idempotente por referencia y conserva la fecha de creación local', () => {
    const db = createTestDatabase()
    ingestTickets(db, [ticket()], now)
    const before = getTicketView(db, 1)

    const result = ingestTickets(
      db,
      [
        ticket({
          subject: 'Actualizado',
          status: 'resolved',
          description: 'Detalle nuevo',
        }),
      ],
      new Date('2026-10-19T12:00:00.000Z'),
    )

    expect(result).toMatchObject({ created: 0, updated: 1 })

    const after = getTicketView(db, 1)
    expect(after.subject).toBe('Actualizado')
    expect(after.statusLabel).toBe('Resuelto')
    expect(after.createdAt).toBe(before.createdAt)
    expect(after.lastSyncedAt).not.toBe(before.lastSyncedAt)

    db.close()
  })

  it('rechaza filas inválidas, duplicadas en el lote e importa las válidas', () => {
    const db = createTestDatabase()
    const result = ingestTickets(
      db,
      [
        ticket({ reference: 'NO-REF' }),
        ticket({ reference: 'R-200', subject: ' ' }),
        ticket({ reference: 'R-201', reportedAt: '2026-02-30' }),
        ticket({ reference: 'R-202' }),
        ticket({ reference: 'R-202' }),
      ],
      now,
    )

    expect(result.created).toBe(1)
    expect(result.rejected).toHaveLength(4)
    expect(listTicketViews(db, '')).toHaveLength(1)

    db.close()
  })

  it('actualiza el estado de sincronización', () => {
    const db = createTestDatabase()

    expect(getSyncStatus(db)).toMatchObject({
      status: 'never',
      createdCount: 0,
      updatedCount: 0,
    })

    ingestTickets(db, [ticket()], now)

    expect(getSyncStatus(db)).toEqual({
      status: 'success',
      lastStartedAt: now.toISOString(),
      lastFinishedAt: now.toISOString(),
      message: null,
      createdCount: 1,
      updatedCount: 0,
      rejectedCount: 0,
      autoSyncEnabled: true,
      intervalMinutes: 15,
      authBlocked: false,
      configured: false,
    })

    db.close()
  })

  it('conserva tickets que ya no vienen en una sincronización posterior', () => {
    const db = createTestDatabase()
    ingestTickets(
      db,
      [
        ticket({ reference: 'R-300', subject: 'Uno' }),
        ticket({ reference: 'R-301', subject: 'Dos' }),
      ],
      now,
    )

    ingestTickets(db, [ticket({ reference: 'R-300', subject: 'Uno actualizado' })], now)

    expect(listTicketViews(db, '').map((item) => item.reference)).toEqual([
      'R-301',
      'R-300',
    ])

    db.close()
  })
})

describe('búsqueda y presentación', () => {
  function seed(db: ReturnType<typeof createTestDatabase>) {
    ingestTickets(
      db,
      [
        ticket({
          reference: 'R-400',
          subject: 'Caso Muñoz',
          description: 'Texto con secreto',
          analyst: 'JORGE PACOMPIA',
        }),
        ticket({
          reference: 'R-401',
          subject: 'Cumplimiento al 100%',
          status: 'waiting',
          analyst: 'ANA TORRES',
          description: 'Texto con secreto',
        }),
      ],
      now,
    )
  }

  it('busca por referencia, asunto, resumen y analista, y filtra/ordena por fecha', () => {
    const db = createTestDatabase()
    seed(db)

    expect(listTicketViews(db, 'R-400')).toHaveLength(1)
    expect(listTicketViews(db, 'MUÑOZ')).toHaveLength(1)
    expect(listTicketViews(db, 'ana torres')).toHaveLength(1)
    expect(listTicketViews(db, 'secreto')).toHaveLength(2)
    expect(
      listTicketViews(db, { status: 'waiting', analyst: 'ana' }).map(
        (t) => t.reference,
      ),
    ).toEqual(['R-401'])
    expect(
      listTicketViews(db, {
        dateFrom: '2026-10-01',
        dateTo: '2026-10-01',
        sort: 'date_asc',
      }).map((t) => t.reference),
    ).toEqual(['R-400', 'R-401'])

    db.close()
  })

  it('conserva tildes y Ñ en la búsqueda', () => {
    const db = createTestDatabase()
    seed(db)

    expect(listTicketViews(db, 'muñoz')).toHaveLength(1)
    expect(listTicketViews(db, 'munoz')).toHaveLength(0)

    db.close()
  })

  it('trata los comodines como texto literal', () => {
    const db = createTestDatabase()
    seed(db)

    expect(listTicketViews(db, '100%')).toHaveLength(1)
    expect(listTicketViews(db, '100_')).toHaveLength(0)

    db.close()
  })

  it('muestra un estado desconocido sin inventar traducción', () => {
    const db = createTestDatabase()
    seed(db)

    expect(statusLabel('waiting')).toBe('waiting')
    expect(statusLabel('closed')).toBe('Cerrado')

    db.close()
  })

  it('devuelve 404 de dominio para un anexo inexistente', () => {
    const db = createTestDatabase()

    expect(() => attachmentDownload(db, 999)).toThrow(/anexo/)

    db.close()
  })
})

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createItopClient,
  extractAttachmentNamesFromExportHtml,
  extractTicketsFromCsv,
  extractTicketsFromHtml,
  extractTicketsFromJson,
  ItopAuthError,
} from './itop-client'
import { createHelpdeskScheduler } from './scheduler'
import { createHelpdeskSyncCoordinator } from './sync'
import type { HelpdeskClientConfig } from './config'

function clientConfig(overrides: Partial<HelpdeskClientConfig> = {}): HelpdeskClientConfig {
  return {
    url: 'https://mesadeayuda.cajalosandes.pe/pages/UI.php',
    user: 'antony',
    password: 'secret',
    requester: 'Jesus Arratia',
    ticketsUrl: '',
    usernameField: '',
    passwordField: '',
    maxPages: 3,
    configured: true,
    ...overrides,
  }
}

describe('extractores de Combodo iTop', () => {
  it('extrae requerimientos R-* desde tabla HTML filtrando por Reportado por', () => {
    const html = `
      <table>
        <thead>
          <tr>
            <th>Requerimiento</th>
            <th>Asunto</th>
            <th>Organización</th>
            <th>Reportado por</th>
            <th>Fecha de Inicio</th>
            <th>Estatus</th>
            <th>Analista</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><a href="/pages/UI.php?operation=details&class=UserRequest&id=10">R-00101</a></td>
            <td>Acceso a BD QA</td>
            <td>QA</td>
            <td>Jesus Arratia</td>
            <td>30/11/2026</td>
            <td>Asignado</td>
            <td>JORGE</td>
          </tr>
          <tr>
            <td><a href="/pages/UI.php?operation=details&class=UserRequest&id=11">R-00102</a></td>
            <td>Otro usuario</td>
            <td>QA</td>
            <td>Maria Perez</td>
            <td>30/11/2026</td>
            <td>Nuevo</td>
            <td>ANA</td>
          </tr>
          <tr>
            <td>I-00999</td>
            <td>Incidente ignorado</td>
            <td>QA</td>
            <td>Jesus Arratia</td>
            <td>30/11/2026</td>
            <td>Nuevo</td>
            <td>ANA</td>
          </tr>
        </tbody>
      </table>
    `
    const tickets = extractTicketsFromHtml(html, 'Jesus Arratia')
    expect(tickets).toHaveLength(1)
    expect(tickets[0]).toMatchObject({
      reference: 'R-00101',
      subject: 'Acceso a BD QA',
      requester: 'Jesus Arratia',
      reportedAt: '2026-11-30',
      status: 'Asignado',
      analyst: 'JORGE',
    })
  })

  it('extrae requerimientos R-* desde JSON y CSV de export-v2', () => {
    const fromJson = extractTicketsFromJson(
      {
        code: 0,
        objects: {
          'UserRequest::50': {
            key: '50',
            fields: {
              ref: 'R-00050',
              title: 'Permisos GitLab',
              status: 'resolved',
              description: 'Detalle del ticket',
              caller_id_friendlyname: 'Jesus Arratia',
              org_id_friendlyname: 'Los Andes',
              team_id_friendlyname: 'TI',
              agent_id_friendlyname: 'Carlos',
              start_date: '2026-11-28 10:15:00',
            },
          },
        },
      },
      'jesus arratia',
    )
    expect(fromJson).toHaveLength(1)
    expect(fromJson[0]).toMatchObject({
      reference: 'R-00050',
      subject: 'Permisos GitLab',
      reportedAt: '2026-11-28',
    })

    const csv = [
      '"Id (Clave Primaria)","Ref","Asunto","Estatus","Descripción","Reportado por","Organización","Grupo","Analista","Fecha de Inicio"',
      '289447,"R-00051","Revisión, logs","Solucionado","Detalle con tilde","JESUS ARRATIA","HelpDesk_TI","Tecnologias","HONORIO","2026-11-29"',
    ].join('\n')
    const fromCsv = extractTicketsFromCsv(csv, 'Jesus Arratia')
    expect(fromCsv).toHaveLength(1)
    expect(fromCsv[0]).toMatchObject({
      reference: 'R-00051',
      subject: 'Revisión, logs',
      status: 'Solucionado',
      description: 'Detalle con tilde',
      organization: 'HelpDesk_TI',
      team: 'Tecnologias',
      analyst: 'HONORIO',
      reportedAt: '2026-11-29',
    })
  })
})

describe('cliente iTop, coordinador y scheduler', () => {
  it('inicia sesión, descarga detalle + adjuntos y los guarda localmente', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qabase-helpdesk-att-'))
    const db = createTestDatabase()

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/pages/UI.php') && (!init?.method || init.method === 'GET')) {
        return new Response(
          '<form action="/pages/UI.php" method="post"><input name="auth_user" type="text"><input name="auth_pwd" type="password"></form>',
          {
            status: 200,
            headers: {
              'content-type': 'text/html',
              'set-cookie': 'PHPSESSID=abc123; Path=/',
            },
          },
        )
      }
      if (url.endsWith('/pages/UI.php') && init?.method === 'POST') {
        return new Response('<div>!Hola JESUS!</div>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      if (url.includes('export-v2.php') && url.includes('format=json')) {
        return new Response(
          JSON.stringify({
            code: 0,
            objects: {
              'UserRequest::77': {
                key: '77',
                fields: {
                  ref: 'R-00077',
                  title: 'Despliegue QA',
                  status: 'assigned',
                  caller_id_friendlyname: 'Jesus Arratia',
                  start_date: '2026-11-30',
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('operation=details&class=UserRequest&id=77')) {
        return new Response(
          `<div data-attribute-code="description">Necesito acceso</div>
           <a href="/pages/ajax.document.php?operation=download_document&class=Attachment&id=501">evidencia.png</a>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      if (url.includes('ajax.document.php') && url.includes('id=501')) {
        return new Response(Uint8Array.from([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
      }
      return new Response('Not found', { status: 404 })
    }

    const coordinator = createHelpdeskSyncCoordinator({
      db,
      clock: () => now,
      getConfig: () => clientConfig(),
      attachmentsDir: dir,
      createClient: (cfg) => createItopClient(cfg, fetchMock),
    })

    const result = await coordinator.runSync({
      manual: true,
    })

    expect(result?.created).toBe(1)
    const tickets = listTicketViews(db, '')
    expect(tickets).toHaveLength(1)
    expect(tickets[0]?.description).toBe('Necesito acceso')
    expect(tickets[0]?.attachments).toHaveLength(1)
    expect(tickets[0]?.attachments[0]).toMatchObject({
      fileName: 'evidencia.png',
      contentType: 'image/png',
      sizeBytes: 4,
      previewUrl: '/api/helpdesk/attachments/1/download?inline=1',
    })

    const row = attachmentDownload(db, 1)
    expect(readFileSync(row.storagePath!)).toEqual(Buffer.from([137, 80, 78, 71]))

    rmSync(dir, { recursive: true, force: true })
    db.close()
  })

  it('extrae tickets y adjuntos vía export-v2 CSV y omite redescargar adjuntos cacheados', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qabase-helpdesk-csv-'))
    const db = createTestDatabase()
    let attachmentDownloads = 0

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/pages/UI.php') && (!init?.method || init.method === 'GET')) {
        return new Response(
          '<form action="/pages/UI.php" method="post"><input name="auth_user" type="text"><input name="auth_pwd" type="password"></form>',
          {
            status: 200,
            headers: {
              'content-type': 'text/html',
              'set-cookie': 'PHPSESSID=csv123; Path=/',
            },
          },
        )
      }
      if (url.endsWith('/pages/UI.php') && init?.method === 'POST') {
        return new Response('<div>!Hola JESUS!</div>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      if (url.includes('export-v2.php') && url.includes('Attachment') && url.includes('format=csv')) {
        const attCsv = [
          '"Id (Clave Primaria)","Elemento","Clase de Elemento","Contenido"',
          '36,250186,"UserRequest",https://mesadeayuda.cajalosandes.pe/pages/ajax.document.php?operation=download_document&class=Attachment&id=36&field=contents',
        ].join('\n')
        return new Response(attCsv, {
          status: 200,
          headers: { 'content-type': 'text/csv;charset=utf-8' },
        })
      }
      if (url.includes('export-v2.php') && url.includes('UserRequest') && url.includes('format=csv')) {
        const csv = [
          '"Id (Clave Primaria)","Ref","Asunto","Estatus","Descripción","Reportado por","Organización","Grupo","Analista","Fecha de Inicio"',
          '250186,"R-250186","Acceso QA","Cerrado","Acceso completo","JESUS ARRATIA","HelpDesk_TI","TI","ANA","2026-11-01 09:00:00"',
        ].join('\n')
        return new Response(csv, {
          status: 200,
          headers: { 'content-type': 'text/csv;charset=utf-8' },
        })
      }
      if (url.includes('ajax.document.php') && url.includes('id=36')) {
        attachmentDownloads += 1
        return new Response(Uint8Array.from([37, 80, 68, 70]), {
          status: 200,
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename="solicitud.pdf"',
          },
        })
      }
      return new Response('Not found', { status: 404 })
    }

    const coordinator = createHelpdeskSyncCoordinator({
      db,
      clock: () => now,
      getConfig: () => clientConfig({ requester: 'JESUS ARRATIA' }),
      attachmentsDir: dir,
      createClient: (cfg) => createItopClient(cfg, fetchMock),
    })

    const result = await coordinator.runSync({ manual: true })
    expect(result?.created).toBe(1)
    expect(attachmentDownloads).toBe(1)

    const tickets = listTicketViews(db, '')
    expect(tickets[0]).toMatchObject({
      reference: 'R-250186',
      status: 'Cerrado',
      description: 'Acceso completo',
      organization: 'HelpDesk_TI',
    })
    expect(tickets[0]?.attachments[0]).toMatchObject({
      fileName: 'solicitud.pdf',
      contentType: 'application/pdf',
      sizeBytes: 4,
    })

    const secondSync = await coordinator.runSync({ manual: true })
    expect(secondSync?.updated).toBe(1)
    expect(attachmentDownloads).toBe(1)

    rmSync(dir, { recursive: true, force: true })
    db.close()
  })

  it('activa el circuit breaker tras 1 fallo de login y bloquea auto-sync', async () => {
    const db = createTestDatabase()
    let calls = 0

    const coordinator = createHelpdeskSyncCoordinator({
      db,
      clock: () => now,
      getConfig: () => clientConfig(),
      createClient: () => ({
        async fetchUserRequests() {
          calls += 1
          throw new ItopAuthError('Credenciales inválidas')
        },
        clearSession() {},
      }),
    })

    await expect(
      coordinator.runSync({
        manual: true,
      }),
    ).rejects.toThrow(/Credenciales inválidas/)

    expect(calls).toBe(1)
    expect(coordinator.getStatus().authBlocked).toBe(true)

    const scheduler = createHelpdeskScheduler({
      coordinator,
      clock: () => new Date(now.getTime() + 60 * 60_000),
    })
    await scheduler.tick()
    expect(calls).toBe(1)

    db.close()
  })

  it('extrae nombres reales desde export-v2 format=html y refresca adjunto-* en disco', async () => {
    const htmlExport = `
      <table class="listResults"><tbody>
        <tr>
          <td><span title="Anexo::12818"><a href="/pages/UI.php?operation=details&class=Attachment&id=12818">UserRequest </a></span></td>
          <td>Formato Habilitacion Firewall (QA) - Mvillacorta.xlsx (11.3KB / 2 <i class="fas fa-cloud-download-alt"></i>)<br/></td>
        </tr>
        <tr>
          <td><span title="Anexo::12819"><a href="/pages/UI.php?operation=details&class=Attachment&id=12819">UserRequest </a></span></td>
          <td>RE_ Solicitud de V.B. - Bus QA.eml (33.9KB / 0)<br/></td>
        </tr>
      </tbody></table>`
    const parsedMap = extractAttachmentNamesFromExportHtml(htmlExport)
    expect(parsedMap.get('12818')).toBe('Formato Habilitacion Firewall (QA) - Mvillacorta.xlsx')
    expect(parsedMap.get('12819')).toBe('RE_ Solicitud de V.B. - Bus QA.eml')

    const dir = mkdtempSync(join(tmpdir(), 'qabase-helpdesk-names-'))
    const db = createTestDatabase()
    let phase = 1

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/pages/UI.php') && (!init?.method || init.method === 'GET')) {
        return new Response(
          '<form action="/pages/UI.php" method="post"><input name="auth_user" type="text"><input name="auth_pwd" type="password"></form>',
          { status: 200, headers: { 'content-type': 'text/html', 'set-cookie': 'PHPSESSID=n1; Path=/' } },
        )
      }
      if (url.endsWith('/pages/UI.php') && init?.method === 'POST') {
        return new Response('<div>!Hola JESUS!</div>', { status: 200, headers: { 'content-type': 'text/html' } })
      }
      if (url.includes('export-v2.php') && url.includes('Attachment') && url.includes('format=csv')) {
        return new Response(
          [
            '"Id (Clave Primaria)","Elemento","Clase de Elemento","Contenido"',
            '12818,289159,"UserRequest",https://mesadeayuda.cajalosandes.pe/pages/ajax.document.php?operation=download_document&class=Attachment&id=12818&field=contents&s=abc&cache=86400',
          ].join('\n'),
          { status: 200, headers: { 'content-type': 'text/csv;charset=utf-8' } },
        )
      }
      if (url.includes('export-v2.php') && url.includes('Attachment') && url.includes('format=html')) {
        if (phase === 1) return new Response('error', { status: 500 })
        return new Response(htmlExport, { status: 200, headers: { 'content-type': 'text/html;charset=utf-8' } })
      }
      if (url.includes('export-v2.php') && url.includes('UserRequest') && url.includes('format=csv')) {
        return new Response(
          [
            '"Id (Clave Primaria)","Ref","Asunto","Estatus","Descripción","Reportado por","Organización","Grupo","Analista","Fecha de Inicio"',
            '289159,"R-289174","Bus QA","Solucionado","Detalle","JESUS ARRATIA","HelpDesk_TI","Tec","JORGE","2026-11-30 09:00:00"',
          ].join('\n'),
          { status: 200, headers: { 'content-type': 'text/csv;charset=utf-8' } },
        )
      }
      if (url.includes('ajax.document.php') && url.includes('id=12818')) {
        const hasCache = url.includes('cache=86400')
        const headers: Record<string, string> = {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }
        if (phase === 2 && !hasCache) {
          headers['content-disposition'] = 'attachment; filename="Formato Habilitacion Firewall (QA) - Mvillacorta.xlsx"'
        }
        return new Response(Uint8Array.from([80, 75, 3, 4]), { status: 200, headers })
      }
      return new Response('Not found', { status: 404 })
    }

    const coordinator = createHelpdeskSyncCoordinator({
      db,
      clock: () => now,
      getConfig: () => clientConfig({ requester: 'JESUS ARRATIA' }),
      attachmentsDir: dir,
      createClient: (cfg) => createItopClient(cfg, fetchMock),
    })

    await coordinator.runSync({ manual: true })
    const placeholderFile = join(dir, 'R-289174', 'att-12818-adjunto-12818')
    expect(existsSync(placeholderFile)).toBe(true)
    expect(listTicketViews(db, '')[0]?.attachments[0]?.fileName).toBe('adjunto-12818')

    phase = 2
    await coordinator.runSync({ manual: true })
    const updatedAtt = listTicketViews(db, '')[0]?.attachments[0]
    expect(updatedAtt?.fileName).toBe('Formato Habilitacion Firewall (QA) - Mvillacorta.xlsx')
    expect(existsSync(placeholderFile)).toBe(false)
    expect(
      existsSync(join(dir, 'R-289174', 'att-12818-Formato_Habilitacion_Firewall__QA__-_Mvillacorta.xlsx')),
    ).toBe(true)

    rmSync(dir, { recursive: true, force: true })
    db.close()
  })

  it('conserva los tickets si el export de adjuntos sufre timeout', async () => {
    const db = createTestDatabase()

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/pages/UI.php') && (!init?.method || init.method === 'GET')) {
        return new Response(
          '<form action="/pages/UI.php" method="post"><input name="auth_user" type="text"><input name="auth_pwd" type="password"></form>',
          { status: 200, headers: { 'content-type': 'text/html', 'set-cookie': 'PHPSESSID=t1; Path=/' } },
        )
      }
      if (url.endsWith('/pages/UI.php') && init?.method === 'POST') {
        return new Response('<div>!Hola JESUS!</div>', { status: 200, headers: { 'content-type': 'text/html' } })
      }
      if (url.includes('export-v2.php') && url.includes('UserRequest') && url.includes('format=csv')) {
        const csv = [
          '"Id (Clave Primaria)","Ref","Asunto","Estatus","Descripción","Reportado por","Organización","Grupo","Analista","Fecha de Inicio"',
          '293501,"R-293501","Cambio de variable","Solucionado","Detalle","JESUS ARRATIA","HelpDesk_TI","TI","ANA","2026-12-29 18:48:12"',
        ].join('\n')
        return new Response(csv, { status: 200, headers: { 'content-type': 'text/csv;charset=utf-8' } })
      }
      if (url.includes('export-v2.php') && url.includes('Attachment') && url.includes('format=csv')) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      }
      return new Response('Not found', { status: 404 })
    }

    const coordinator = createHelpdeskSyncCoordinator({
      db,
      clock: () => now,
      getConfig: () => clientConfig({ requester: 'JESUS ARRATIA' }),
      createClient: (cfg) => createItopClient(cfg, fetchMock),
    })

    const result = await coordinator.runSync({ manual: true })
    expect(result?.created).toBe(1)
    expect(listTicketViews(db, '').map((t) => t.reference)).toEqual(['R-293501'])
    expect(coordinator.getStatus()).toMatchObject({
      status: 'success',
      authBlocked: false,
    })

    db.close()
  })

  it('traduce timeout en el login a un error legible sin activar authBlocked', async () => {
    const db = createTestDatabase()

    const fetchMock: typeof fetch = async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    }

    const coordinator = createHelpdeskSyncCoordinator({
      db,
      clock: () => now,
      getConfig: () => clientConfig(),
      createClient: (cfg) => createItopClient(cfg, fetchMock),
    })

    await expect(coordinator.runSync({ manual: true })).rejects.toThrow(
      /Tiempo de espera agotado al consultar Mesa de Ayuda/,
    )
    expect(coordinator.getStatus()).toMatchObject({
      status: 'error',
      authBlocked: false,
    })

    db.close()
  })
})
