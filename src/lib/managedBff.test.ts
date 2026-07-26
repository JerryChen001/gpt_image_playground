import { afterEach, describe, expect, it, vi } from 'vitest'

import { abortManagedBffRequests, buildManagedBffUrl, isManagedBffMode, registerManagedBffRequest } from './managedBff'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('managed BFF mode', () => {
  it('can be explicitly enabled for managed deployments', () => {
    vi.stubEnv('VITE_MANAGED_BFF_MODE', 'true')
    expect(isManagedBffMode()).toBe(true)
  })

  it('builds same-origin model API URLs', () => {
    expect(buildManagedBffUrl('/images/generations')).toBe('/bff/openai/v1/images/generations')
  })

  it('aborts and waits for managed requests before an account switch', async () => {
    vi.stubEnv('VITE_MANAGED_BFF_MODE', 'true')
    const controller = new AbortController()
    const unregister = registerManagedBffRequest(controller)
    let completed = false
    const aborting = abortManagedBffRequests().then(() => {
      completed = true
    })

    expect(controller.signal.aborted).toBe(true)
    await Promise.resolve()
    expect(completed).toBe(false)
    unregister()
    await aborting
    expect(completed).toBe(true)
  })
})
