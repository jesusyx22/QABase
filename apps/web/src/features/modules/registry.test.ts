import { describe, expect, it } from 'vitest'
import { MODULES, visibleModules } from './registry'

describe('registro de módulos', () => {
  it('ubica Accesos en Principal', () => {
    const accesses = MODULES.find((module) => module.id === 'accesses')
    expect(accesses?.group).toBe('principal')
    expect(accesses?.path).toBe('accesos')
    expect(accesses?.permission).toBe('accesos.ver')
  })

  it('solo muestra Accesos con el permiso de lectura', () => {
    expect(visibleModules(['accesos.ver']).map((module) => module.id)).toContain(
      'accesses',
    )
    expect(visibleModules([]).map((module) => module.id)).not.toContain(
      'accesses',
    )
  })

  it('ubica Proxies en Principal y lo muestra con proxies.ver', () => {
    const proxies = MODULES.find((module) => module.id === 'proxies')
    expect(proxies?.group).toBe('principal')
    expect(proxies?.path).toBe('proxies')
    expect(proxies?.permission).toBe('proxies.ver')
    expect(visibleModules(['proxies.ver']).map((module) => module.id)).toContain(
      'proxies',
    )
    expect(visibleModules([]).map((module) => module.id)).not.toContain(
      'proxies',
    )
  })

  it('ubica MongoDB en Principal y lo muestra con mongodb.ver', () => {
    const mongo = MODULES.find((module) => module.id === 'mongodb')
    expect(mongo?.group).toBe('principal')
    expect(mongo?.path).toBe('mongodb')
    expect(mongo?.permission).toBe('mongodb.ver')
    expect(visibleModules(['mongodb.ver']).map((module) => module.id)).toContain(
      'mongodb',
    )
    expect(visibleModules([]).map((module) => module.id)).not.toContain(
      'mongodb',
    )
  })
})
