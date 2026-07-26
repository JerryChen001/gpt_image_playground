import type { PublicApiKey, PublicModel, YyhubApiKey, YyhubAuthResponse, YyhubTotpResponse, YyhubUser } from './types.js'

interface ApiEnvelope<T> {
  code: number
  message: string
  reason?: string
  data?: T
}

interface PaginatedData<T> {
  items: T[]
  total: number
  page: number
  page_size: number
  pages: number
}

export class YyhubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | string,
    readonly reason?: string,
  ) {
    super(message)
  }
}

function maskKey(key: string) {
  if (key.length <= 8) return '****'
  return `${key.slice(0, 4)}****${key.slice(-4)}`
}

export function toPublicApiKey(key: YyhubApiKey): PublicApiKey {
  return {
    id: key.id,
    name: key.name,
    maskedKey: maskKey(key.key),
    status: key.status,
    quota: key.quota,
    quotaUsed: key.quota_used,
    expiresAt: key.expires_at,
    lastUsedAt: key.last_used_at,
  }
}

export class YyhubClient {
  readonly baseUrl: string

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, '')
    if (!this.baseUrl.startsWith('https://') && process.env.NODE_ENV === 'production') {
      throw new Error('YYHUB_BASE_URL must use HTTPS in production')
    }
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}/api/v1/${path.replace(/^\/+/, '')}`, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      signal: AbortSignal.timeout(30_000),
    })
    const payload = await response.json().catch(() => null) as ApiEnvelope<T> | null

    if (!response.ok || !payload || payload.code !== 0 || payload.data === undefined) {
      throw new YyhubError(
        payload?.message || `yyhub request failed (${response.status})`,
        response.status,
        payload?.code ?? response.status,
        payload?.reason,
      )
    }
    return payload.data
  }

  login(email: string, password: string, turnstileToken = '') {
    return this.request<YyhubAuthResponse | YyhubTotpResponse>('auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, turnstile_token: turnstileToken }),
    })
  }

  login2FA(tempToken: string, totpCode: string) {
    return this.request<YyhubAuthResponse>('auth/login/2fa', {
      method: 'POST',
      body: JSON.stringify({ temp_token: tempToken, totp_code: totpCode }),
    })
  }

  refresh(refreshToken: string) {
    return this.request<Pick<YyhubAuthResponse, 'access_token' | 'refresh_token' | 'expires_in'>>('auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken }),
    })
  }

  getCurrentUser(accessToken: string) {
    return this.request<YyhubUser>('auth/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  }

  listKeys(accessToken: string) {
    return this.request<PaginatedData<YyhubApiKey>>('keys?page=1&page_size=1000', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  }

  getKey(accessToken: string, keyId: number) {
    return this.request<YyhubApiKey>(`keys/${keyId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  }

  async listModels(apiKey: string): Promise<PublicModel[]> {
    const response = await fetch(`${this.baseUrl}/v1/models`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(30_000),
    })
    const payload = await response.json().catch(() => null) as {
      data?: Array<{ id?: unknown; display_name?: unknown; name?: unknown }>
      error?: { message?: string; code?: string }
    } | null
    if (!response.ok || !Array.isArray(payload?.data)) {
      throw new YyhubError(
        payload?.error?.message || `模型列表请求失败 (${response.status})`,
        response.status,
        payload?.error?.code || response.status,
      )
    }
    return payload.data
      .filter((item): item is { id: string; display_name?: string; name?: string } => typeof item.id === 'string' && item.id.length > 0)
      .map((item) => ({
        id: item.id,
        displayName: typeof item.display_name === 'string'
          ? item.display_name
          : typeof item.name === 'string' ? item.name : item.id,
      }))
  }
}
