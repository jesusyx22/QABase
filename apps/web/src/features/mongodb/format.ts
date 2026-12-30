import type { MongoEnvironment } from '@qabase/shared'

export const MONGO_ENVIRONMENT_OPTIONS: Array<{
  value: MongoEnvironment
  label: string
}> = [
  { value: 'cert', label: 'Certificación' },
  { value: 'qa', label: 'QA' },
  { value: 'dev', label: 'Desarrollo' },
  { value: 'production', label: 'Producción' },
  { value: 'other', label: 'Otro' },
]

export function mongoEnvironmentLabel(env: MongoEnvironment): string {
  return (
    MONGO_ENVIRONMENT_OPTIONS.find((item) => item.value === env)?.label ?? env
  )
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`
}

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0m'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function generateSecurePassword(length = 16): string {
  const alphabet =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%_-'
  const random = new Uint32Array(length)
  crypto.getRandomValues(random)
  let result = ''
  for (let i = 0; i < length; i += 1) {
    result += alphabet[random[i]! % alphabet.length]!
  }
  return result
}

export function withTargetDbInUri(uri: string, targetDb: string): string {
  const cleanDb = targetDb.trim()
  if (!cleanDb) return uri
  const qIndex = uri.indexOf('?')
  const base = qIndex >= 0 ? uri.slice(0, qIndex) : uri
  const query = qIndex >= 0 ? uri.slice(qIndex) : ''
  const schemeEnd = base.indexOf('://')
  if (schemeEnd < 0) return uri
  const slashAfterHost = base.indexOf('/', schemeEnd + 3)
  const hostPart =
    slashAfterHost >= 0 ? base.slice(0, slashAfterHost) : base
  return `${hostPart}/${encodeURIComponent(cleanDb)}${query}`
}
