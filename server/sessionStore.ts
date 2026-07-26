import { randomBytes } from 'node:crypto'

import type { Session, YyhubAuthResponse } from './types.js'

export const SESSION_COOKIE = 'yoyo_session'
export const SESSION_IDLE_TTL_MS = 24 * 60 * 60 * 1000
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export class SessionStore {
  private readonly sessions = new Map<string, Session>()

  constructor(
    private readonly maxTotal = 500,
    private readonly maxPerUser = 3,
  ) {}

  private deleteOldest(sessions: Session[]) {
    const oldest = sessions.reduce<Session | null>((result, session) => {
      if (!result) return session
      return session.createdAt < result.createdAt ? session : result
    }, null)
    if (oldest) this.sessions.delete(oldest.id)
  }

  create(auth: YyhubAuthResponse): Session {
    const userSessions = [...this.sessions.values()].filter((session) => session.user.id === auth.user.id)
    while (userSessions.length >= this.maxPerUser) {
      const oldest = userSessions.reduce((result, session) => session.createdAt < result.createdAt ? session : result)
      this.sessions.delete(oldest.id)
      userSessions.splice(userSessions.indexOf(oldest), 1)
    }
    while (this.sessions.size >= this.maxTotal) this.deleteOldest([...this.sessions.values()])

    const now = Date.now()
    const session: Session = {
      id: randomBytes(32).toString('base64url'),
      accessToken: auth.access_token,
      refreshToken: auth.refresh_token ?? '',
      accessExpiresAt: now + (auth.expires_in ?? 900) * 1000,
      createdAt: now,
      lastAccessAt: now,
      user: auth.user,
      selectedKey: null,
      models: null,
    }
    this.sessions.set(session.id, session)
    return session
  }

  get(id: string | undefined, now = Date.now()): Session | null {
    if (!id) return null
    const session = this.sessions.get(id)
    if (!session) return null

    if (now - session.lastAccessAt > SESSION_IDLE_TTL_MS || now - session.createdAt > SESSION_ABSOLUTE_TTL_MS) {
      this.sessions.delete(id)
      return null
    }

    session.lastAccessAt = now
    return session
  }

  delete(id: string | undefined) {
    if (id) this.sessions.delete(id)
  }

  cleanup(now = Date.now()) {
    for (const [id, session] of this.sessions) {
      if (now - session.lastAccessAt > SESSION_IDLE_TTL_MS || now - session.createdAt > SESSION_ABSOLUTE_TTL_MS) {
        this.sessions.delete(id)
      }
    }
  }

  size() {
    return this.sessions.size
  }
}
