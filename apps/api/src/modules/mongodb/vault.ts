import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto'
import { HttpError } from '../../core/errors'

const VAULT_PREFIX = 'v1'

export type ParsedMongoUri = {
  protocol: 'mongodb' | 'mongodb+srv'
  username: string
  password: string
  hosts: string[]
  hostsSummary: string
  defaultDb: string
  replicaSet: string | null
  authSource: string
  queryParams: Array<[string, string]>
}

export function deriveVaultKey(sessionSecret: string): Buffer {
  const derived = hkdfSync(
    'sha256',
    Buffer.from(sessionSecret, 'utf8'),
    Buffer.from('qabase-mongo-vault-v1', 'utf8'),
    Buffer.from('aes-256-gcm', 'utf8'),
    32,
  )
  return Buffer.from(derived)
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return [
    VAULT_PREFIX,
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':')
}

export function decryptSecret(payload: string, key: Buffer): string {
  const parts = payload.split(':')
  const [, ivPart, tagPart, dataPart] = parts
  if (parts.length !== 4 || parts[0] !== VAULT_PREFIX || !ivPart || !tagPart || !dataPart) {
    throw new HttpError('internal', 500, 'Credencial cifrada con formato inválido.')
  }

  try {
    const iv = Buffer.from(ivPart, 'base64url')
    const tag = Buffer.from(tagPart, 'base64url')
    const data = Buffer.from(dataPart, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
    return decrypted.toString('utf8')
  } catch {
    throw new HttpError(
      'internal',
      500,
      'No se pudo descifrar la credencial almacenada. Verifica el secreto de sesión.',
    )
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function parseMongoUri(rawUri: string): ParsedMongoUri {
  const trimmed = rawUri.trim()
  let protocol: 'mongodb' | 'mongodb+srv'
  let rest: string

  if (trimmed.startsWith('mongodb+srv://')) {
    protocol = 'mongodb+srv'
    rest = trimmed.slice('mongodb+srv://'.length)
  } else if (trimmed.startsWith('mongodb://')) {
    protocol = 'mongodb'
    rest = trimmed.slice('mongodb://'.length)
  } else {
    throw new HttpError(
      'invalid_input',
      400,
      'La cadena debe iniciar con mongodb:// o mongodb+srv://.',
    )
  }

  if (!rest || /\s/.test(trimmed)) {
    throw new HttpError(
      'invalid_input',
      400,
      'La cadena de conexión de MongoDB tiene un formato inválido.',
    )
  }

  const queryIndex = rest.indexOf('?')
  const pathAndAuthority = queryIndex >= 0 ? rest.slice(0, queryIndex) : rest
  const queryString = queryIndex >= 0 ? rest.slice(queryIndex + 1) : ''

  const slashIndex = pathAndAuthority.indexOf('/')
  const authority =
    slashIndex >= 0 ? pathAndAuthority.slice(0, slashIndex) : pathAndAuthority
  const defaultDb =
    slashIndex >= 0 ? safeDecode(pathAndAuthority.slice(slashIndex + 1)) : ''

  const atIndex = authority.lastIndexOf('@')
  let username = ''
  let password = ''
  let hostsPart = authority

  if (atIndex >= 0) {
    const userInfo = authority.slice(0, atIndex)
    hostsPart = authority.slice(atIndex + 1)
    const colonIndex = userInfo.indexOf(':')
    if (colonIndex >= 0) {
      username = safeDecode(userInfo.slice(0, colonIndex))
      password = safeDecode(userInfo.slice(colonIndex + 1))
    } else {
      username = safeDecode(userInfo)
    }
  }

  const hosts = hostsPart
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean)

  if (hosts.length === 0) {
    throw new HttpError(
      'invalid_input',
      400,
      'La cadena de conexión debe incluir al menos un host.',
    )
  }

  const queryParams: Array<[string, string]> = []
  if (queryString) {
    for (const pair of queryString.split('&')) {
      if (!pair) continue
      const eqIndex = pair.indexOf('=')
      if (eqIndex >= 0) {
        queryParams.push([
          safeDecode(pair.slice(0, eqIndex)),
          safeDecode(pair.slice(eqIndex + 1)),
        ])
      } else {
        queryParams.push([safeDecode(pair), ''])
      }
    }
  }

  const replicaSetParam = queryParams.find(
    ([key]) => key.toLowerCase() === 'replicaset',
  )?.[1]
  const authSourceParam = queryParams.find(
    ([key]) => key.toLowerCase() === 'authsource',
  )?.[1]

  const hostsSummary =
    hosts.length === 1 ? hosts[0]! : `${hosts[0]!} (+${hosts.length - 1})`

  return {
    protocol,
    username,
    password,
    hosts,
    hostsSummary,
    defaultDb,
    replicaSet: replicaSetParam || null,
    authSource: authSourceParam || defaultDb || 'admin',
    queryParams,
  }
}

export function normalizeMongoUriForDriver(rawUri: string): string {
  const parsed = parseMongoUri(rawUri)
  const credentials = parsed.username
    ? `${encodeURIComponent(parsed.username)}:${encodeURIComponent(parsed.password)}@`
    : ''
  const path = parsed.defaultDb ? `/${encodeURIComponent(parsed.defaultDb)}` : '/'
  const search = new URLSearchParams(parsed.queryParams).toString()
  return `${parsed.protocol}://${credentials}${parsed.hosts.join(',')}${path}${
    search ? `?${search}` : ''
  }`
}

export function maskMongoUri(rawUri: string): string {
  const parsed = parseMongoUri(rawUri)
  const credentials = parsed.username
    ? `${encodeURIComponent(parsed.username)}:******@`
    : ''
  const path = parsed.defaultDb ? `/${encodeURIComponent(parsed.defaultDb)}` : '/'
  const search = new URLSearchParams(parsed.queryParams).toString()
  return `${parsed.protocol}://${credentials}${parsed.hosts.join(',')}${path}${
    search ? `?${search}` : ''
  }`
}

export function buildUserConnectionUri(
  clusterUri: string,
  opts: {
    username: string
    password?: string
    authDb: string
    targetDb?: string
  },
): string {
  const parsed = parseMongoUri(clusterUri)
  const encodedUser = encodeURIComponent(opts.username)
  const secretPart =
    opts.password !== undefined
      ? encodeURIComponent(opts.password)
      : '<CONTRASEÑA>'
  const dbName = opts.targetDb?.trim() || ''
  const path = dbName ? `/${encodeURIComponent(dbName)}` : '/'

  const params = new URLSearchParams()
  for (const [key, value] of parsed.queryParams) {
    if (key.toLowerCase() === 'authsource') continue
    params.set(key, value)
  }
  params.set('authSource', opts.authDb)

  const query = params.toString()
  return `${parsed.protocol}://${encodedUser}:${secretPart}@${parsed.hosts.join(',')}${path}${
    query ? `?${query}` : ''
  }`
}
