import { describe, expect, it } from 'vitest'

import { toPublicApiKey } from './yyhubClient'

describe('toPublicApiKey', () => {
  it('never exposes the complete API key', () => {
    const result = toPublicApiKey({
      id: 12,
      user_id: 7,
      key: 'sk-example-secret-1234',
      name: 'YoYoHub Image',
      group_id: 2,
      status: 'active',
      quota: 20,
      quota_used: 3,
      expires_at: null,
      last_used_at: null,
    })

    expect(result.maskedKey).toBe('sk-e****1234')
    expect(JSON.stringify(result)).not.toContain('example-secret')
    expect(result).not.toHaveProperty('key')
  })
})
