import { describe, expect, it } from 'vitest'

import { SESSION_ABSOLUTE_TTL_MS, SESSION_IDLE_TTL_MS, SessionStore } from './sessionStore'

const auth = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  expires_in: 900,
  token_type: 'Bearer',
  user: {
    id: 1,
    username: 'tester',
    email: 'tester@example.com',
    role: 'user' as const,
    balance: 10,
    status: 'active' as const,
  },
}

describe('SessionStore', () => {
  it('creates and retrieves an isolated session', () => {
    const store = new SessionStore()
    const session = store.create(auth)

    expect(store.get(session.id)).toBe(session)
    expect(session.selectedKey).toBeNull()
    expect(session.id).not.toContain('access-token')
  })

  it('expires idle and absolute sessions', () => {
    const store = new SessionStore()
    const idleSession = store.create(auth)
    idleSession.lastAccessAt = 1
    idleSession.createdAt = 1
    expect(store.get(idleSession.id, SESSION_IDLE_TTL_MS + 2)).toBeNull()

    const absoluteSession = store.create(auth)
    absoluteSession.createdAt = 1
    absoluteSession.lastAccessAt = SESSION_ABSOLUTE_TTL_MS
    expect(store.get(absoluteSession.id, SESSION_ABSOLUTE_TTL_MS + 2)).toBeNull()
  })

  it('evicts the oldest sessions by user and global capacity', () => {
    const store = new SessionStore(2, 1)
    const first = store.create(auth)
    const replacement = store.create(auth)
    expect(store.get(first.id)).toBeNull()
    expect(store.get(replacement.id)).toBe(replacement)

    const secondUser = store.create({ ...auth, user: { ...auth.user, id: 2, email: 'second@example.com' } })
    const thirdUser = store.create({ ...auth, user: { ...auth.user, id: 3, email: 'third@example.com' } })
    expect(store.get(replacement.id)).toBeNull()
    expect(store.get(secondUser.id)).toBe(secondUser)
    expect(store.get(thirdUser.id)).toBe(thirdUser)
  })
})
