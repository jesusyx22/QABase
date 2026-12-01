import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import type { PasswordHasher } from '../core/security/password'
import { LoginThrottle } from '../core/security/throttle'
import { createFirstAdmin } from '../modules/identity/service'
import { upsertAttachment } from '../modules/helpdesk/repository'
import { createHelpdeskSyncCoordinator, ingestTickets } from '../modules/helpdesk/sync'
import { buildServer } from '../server'
import { createTestDatabase } from '../test/db'

const PASSWORD = 'correct horse battery staple'
const SECRET = 'test-secret-with-at-least-32-characters!!'
const ORIGIN = 'http://127.0.0.1:3000'
const SYNC_TOKEN = 'sync-token-with-at-least-32-characters!!'

const hasher: PasswordHasher = {
  async hash(password) {
    return `fake:${password}`
  },
  async verify(passwordHash, password) {
    return passwordHash === `fake:${password}`
  },
}

type Harness = {
  app: FastifyInstance
  db: DatabaseSync
  dir: string
}

const harnesses: Harness[] = []

async function createHarness(ticketsToReturn: Array<{ reference: string; subject: string; status: string }> = []) {
  const db = createTestDatabase()
  const now = new Date('2026-11-30T18:00:00.000Z')
  const dir = mkdtempSync(join(tmpdir(), 'qabase-helpdesk-route-'))
  const coordinator = createHelpdeskSyncCoordinator({
    db,
    clock: () => now,
    attachmentsDir: dir,
    getConfig: () => ({
      url: 'https://mesadeayuda.cajalosandes.pe/pages/UI.php',
      user: 'antony',
      password: 'secret',
      requester: 'Jesus Arratia',
      ticketsUrl: '',
      usernameField: '',
      passwordField: '',
      maxPages: 3,
      configured: true,
    }),
    createClient: () => ({
      async fetchUserRequests() {
        return ticketsToReturn
      },
      clearSession() {},
    }),
  })

  const app = await buildServer({
    db,
    webDistPath: '/nonexistent-web-dist',
    sessionSecret: SECRET,
    syncToken: SYNC_TOKEN,
    hasher,
    decoyHash: 'fake:decoy',
    clock: () => now,
    throttle: new LoginThrottle(() => now),
    allowedOrigins: new Set([ORIGIN]),
    helpdeskCoordinator: coordinator,
  })
  await createFirstAdmin(
    { db, hasher },
    { username: 'admin', password: PASSWORD, now },
  )
  harnesses.push({ app, db, dir })
  return { app, db, dir, now }
}

async function loginAsAdmin(app: FastifyInstance) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/session',
    headers: { origin: ORIGIN },
    payload: { username: 'admin', password: PASSWORD },
  })
  const cookie = login.cookies.find((c) => c.name === 'qabase_session')!
  return {
    cookie: `qabase_session=${cookie.value}`,
    csrf: login.json().csrfToken as string,
  }
}

afterEach(async () => {
  while (harnesses.length > 0) {
    const h = harnesses.pop()!
    await h.app.close()
    h.db.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

describe('rutas de mesa de ayuda directa y adjuntos', () => {
  it('sincroniza requerimientos al pulsar POST /api/helpdesk/sync y actualiza ajustes', async () => {
    const { app } = await createHarness([
      { reference: 'R-910', subject: 'Acceso QA', status: 'new' },
    ])
    const session = await loginAsAdmin(app)

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/helpdesk/sync',
      headers: {
        origin: ORIGIN,
        cookie: session.cookie,
        'x-csrf-token': session.csrf,
      },
    })
    expect(syncRes.statusCode).toBe(200)
    expect(syncRes.json().created).toBe(1)
    expect(syncRes.json().syncStatus.configured).toBe(true)

    const settingsRes = await app.inject({
      method: 'PATCH',
      url: '/api/helpdesk/sync-settings',
      headers: {
        origin: ORIGIN,
        cookie: session.cookie,
        'x-csrf-token': session.csrf,
      },
      payload: { autoSyncEnabled: false, intervalMinutes: 30 },
    })
    expect(settingsRes.statusCode).toBe(200)
    expect(settingsRes.json()).toMatchObject({
      autoSyncEnabled: false,
      intervalMinutes: 30,
    })
  })

  it('sirve adjuntos inline para tipos seguros y como attachment para HTML', async () => {
    const { app, db, dir, now } = await createHarness()
    const session = await loginAsAdmin(app)

    ingestTickets(
      db,
      [{ reference: 'R-920', subject: 'Con adjuntos', status: 'new' }],
      now,
    )
    const pngPath = join(dir, 'img.png')
    const htmlPath = join(dir, 'page.html')
    writeFileSync(pngPath, Buffer.from([137, 80, 78, 71]))
    writeFileSync(htmlPath, '<script>alert(1)</script>')

    upsertAttachment(db, {
      ticketId: 1,
      sourceId: 'att-1',
      fileName: 'img.png',
      contentType: 'image/png',
      sizeBytes: 4,
      storagePath: pngPath,
      now: now.toISOString(),
    })
    upsertAttachment(db, {
      ticketId: 1,
      sourceId: 'att-2',
      fileName: 'page.html',
      contentType: 'text/html',
      sizeBytes: 24,
      storagePath: htmlPath,
      now: now.toISOString(),
    })

    const inlinePng = await app.inject({
      method: 'GET',
      url: '/api/helpdesk/attachments/1/download?inline=1',
      headers: { cookie: session.cookie },
    })
    expect(inlinePng.statusCode).toBe(200)
    expect(inlinePng.headers['content-disposition']).toMatch(/^inline;/)

    const forcedDownloadHtml = await app.inject({
      method: 'GET',
      url: '/api/helpdesk/attachments/2/download?inline=1',
      headers: { cookie: session.cookie },
    })
    expect(forcedDownloadHtml.statusCode).toBe(200)
    expect(forcedDownloadHtml.headers['content-disposition']).toMatch(/^attachment;/)
  })

  it('envia nombre original UTF-8 y fallback ASCII en Content-Disposition', async () => {
    const { app, db, dir, now } = await createHarness()
    const session = await loginAsAdmin(app)

    ingestTickets(
      db,
      [{ reference: 'R-921', subject: 'Con tilde', status: 'new' }],
      now,
    )
    const xlsxPath = join(dir, 'regla.xlsx')
    writeFileSync(xlsxPath, Buffer.from([80, 75, 3, 4]))

    upsertAttachment(db, {
      ticketId: 1,
      sourceId: 'att-10',
      fileName: 'Habilitación Firewall (Bus QA).xlsx',
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: 4,
      storagePath: xlsxPath,
      now: now.toISOString(),
    })

    const res = await app.inject({
      method: 'GET',
      url: '/api/helpdesk/attachments/1/download',
      headers: { cookie: session.cookie },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="Habilitacion Firewall (Bus QA).xlsx"; filename*=UTF-8''Habilitaci%C3%B3n%20Firewall%20%28Bus%20QA%29.xlsx`,
    )
  })
})
