import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HELPDESK_ITOP_BASE_URL } from '@qabase/shared'

export const DEFAULT_HELPDESK_URL = `${HELPDESK_ITOP_BASE_URL}/pages/UI.php`

export type HelpdeskClientConfig = {
  url: string
  user: string
  password: string
  requester: string
  ticketsUrl: string
  usernameField: string
  passwordField: string
  maxPages: number
  configured: boolean
}

function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) {
      continue
    }
    const separator = line.indexOf('=')
    if (separator <= 0) {
      continue
    }
    const key = line.slice(0, separator).trim()
    let value = line.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    result[key] = value
  }
  return result
}

export function loadHelpdeskClientConfig(
  rootDir: string,
  env: NodeJS.ProcessEnv = process.env,
): HelpdeskClientConfig {
  const filePath = join(rootDir, 'data', 'helpdesk.env')
  const fileValues = existsSync(filePath)
    ? parseEnvContent(readFileSync(filePath, 'utf8'))
    : {}

  const read = (key: string, fallback = ''): string => {
    const fromEnv = env[key]
    if (fromEnv !== undefined && fromEnv.trim() !== '') {
      return fromEnv.trim()
    }
    const fromFile = fileValues[key]
    if (fromFile !== undefined && fromFile.trim() !== '') {
      return fromFile.trim()
    }
    return fallback
  }

  const url = read('HELPDESK_URL', DEFAULT_HELPDESK_URL)
  const user = read('HELPDESK_USER')
  const password = read('HELPDESK_PASSWORD')
  const requester = read('HELPDESK_REQUESTER')
  const ticketsUrl = read('HELPDESK_TICKETS_URL')
  const usernameField = read('HELPDESK_USERNAME_FIELD')
  const passwordField = read('HELPDESK_PASSWORD_FIELD')
  const parsedMaxPages = Number.parseInt(read('HELPDESK_MAX_PAGES', '5'), 10)
  const maxPages =
    Number.isInteger(parsedMaxPages) && parsedMaxPages >= 1
      ? Math.min(parsedMaxPages, 20)
      : 5

  return {
    url,
    user,
    password,
    requester,
    ticketsUrl,
    usernameField,
    passwordField,
    maxPages,
    configured: user !== '' && password !== '',
  }
}
