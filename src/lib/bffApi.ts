export interface BffUser {
  id: number
  username: string
  email: string
  avatar_url?: string | null
  role: 'admin' | 'user'
  balance: number
  status: 'active' | 'disabled'
}

export interface BffApiKey {
  id: number
  name: string
  maskedKey: string
  status: 'active' | 'inactive' | 'quota_exhausted' | 'expired'
  quota: number
  quotaUsed: number
  expiresAt: string | null
  lastUsedAt: string | null
}

export interface BffSession {
  authenticated: boolean
  user: BffUser | null
  selectedKey: BffApiKey | null
}

export interface BffModel {
  id: string
  displayName: string
}

export interface BffModels {
  image: BffModel[]
  agent: BffModel[]
  loadedAt: number
}

export interface BffPublicConfig {
  maxInputImages: number
  maxOutputImagesPerRequest: number
  maxImageFileSizeMb: number
  maxAgentBatchItems: number
  maxAgentImageCallsPerTurn: number
  maxAgentBatchConcurrency: number
  maxAgentImagePromptLength: number
  defaultImageModel: string
  defaultAgentModel: string
}

export interface BffLogin2FARequired {
  requires2FA: true
  challengeId: string
  emailMasked?: string
}

export class BffError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string | number,
  ) {
    super(message)
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null
  if (!response.ok) {
    throw new BffError(
      typeof payload?.message === 'string' ? payload.message : `请求失败 (${response.status})`,
      response.status,
      typeof payload?.code === 'string' || typeof payload?.code === 'number' ? payload.code : undefined,
    )
  }
  return payload as T
}

export function getBffSession() {
  return request<BffSession>('/bff/session')
}

export function getBffConfig() {
  return request<BffPublicConfig>('/bff/config')
}

export function loginBff(email: string, password: string) {
  return request<BffSession | BffLogin2FARequired>('/bff/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function loginBff2FA(challengeId: string, code: string) {
  return request<BffSession>('/bff/auth/login/2fa', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  })
}

export function logoutBff() {
  return request<{ success: true }>('/bff/auth/logout', {
    method: 'POST',
    body: '{}',
  })
}

export function listBffKeys() {
  return request<{ items: BffApiKey[]; total: number }>('/bff/keys')
}

export function selectBffKey(keyId: number) {
  return request<{ selectedKey: BffApiKey; models: BffModels | null; modelError: string | null }>('/bff/keys/select', {
    method: 'POST',
    body: JSON.stringify({ keyId }),
  })
}

export function getBffModels() {
  return request<BffModels>('/bff/models')
}

export function refreshBffModels() {
  return request<BffModels>('/bff/models/refresh', { method: 'POST', body: '{}' })
}

export function clearBffKey() {
  return request<{ success: true }>('/bff/keys/clear', {
    method: 'POST',
    body: '{}',
  })
}
