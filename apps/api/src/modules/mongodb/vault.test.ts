import { describe, expect, it } from 'vitest'
import {
  buildUserConnectionUri,
  decryptSecret,
  deriveVaultKey,
  encryptSecret,
  maskMongoUri,
  parseMongoUri,
} from './vault'

const SECRET = 'test-secret-with-at-least-32-characters!!'

describe('mongodb vault & uri helpers', () => {
  it('cifra y descifra secretos con AES-256-GCM y rechaza manipulación', () => {
    const key = deriveVaultKey(SECRET)
    const encrypted = encryptSecret('MiClave#2026', key)
    expect(encrypted).not.toContain('MiClave#2026')
    expect(decryptSecret(encrypted, key)).toBe('MiClave#2026')

    const tampered = `${encrypted.slice(0, -2)}AA`
    expect(() => decryptSecret(tampered, key)).toThrow()
  })

  it('parsea y enmascara una URI de replica set multi-host', () => {
    const uri =
      'mongodb://adminuser:SuperSecret123@mongo01.local:27017,mongo02.local:27017,mongo03.local:27017/?replicaSet=rsCert&authSource=admin'
    const parsed = parseMongoUri(uri)

    expect(parsed.protocol).toBe('mongodb')
    expect(parsed.username).toBe('adminuser')
    expect(parsed.password).toBe('SuperSecret123')
    expect(parsed.hosts).toEqual([
      'mongo01.local:27017',
      'mongo02.local:27017',
      'mongo03.local:27017',
    ])
    expect(parsed.hostsSummary).toBe('mongo01.local:27017 (+2)')
    expect(parsed.replicaSet).toBe('rsCert')
    expect(parsed.authSource).toBe('admin')

    const masked = maskMongoUri(uri)
    expect(masked).not.toContain('SuperSecret123')
    expect(masked).toContain('adminuser:******@mongo01.local:27017')
    expect(masked).toContain('replicaSet=rsCert')
  })

  it('construye cadenas de conexión por usuario con clave o plantilla', () => {
    const clusterUri =
      'mongodb://adminuser:SuperSecret123@mongo01.local:27017,mongo02.local:27017/?replicaSet=rsCert&authSource=admin'

    const full = buildUserConnectionUri(clusterUri, {
      username: 'qa_reader',
      password: 'Clave@QA#1',
      authDb: 'pagos_qa',
      targetDb: 'pagos_qa',
    })
    expect(full).toBe(
      'mongodb://qa_reader:Clave%40QA%231@mongo01.local:27017,mongo02.local:27017/pagos_qa?replicaSet=rsCert&authSource=pagos_qa',
    )

    const template = buildUserConnectionUri(clusterUri, {
      username: 'legacy_user',
      authDb: 'admin',
      targetDb: 'core_qa',
    })
    expect(template).toBe(
      'mongodb://legacy_user:<CONTRASEÑA>@mongo01.local:27017,mongo02.local:27017/core_qa?replicaSet=rsCert&authSource=admin',
    )
  })
})
