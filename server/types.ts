export interface YyhubUser {
  id: number
  username: string
  email: string
  avatar_url?: string | null
  role: 'admin' | 'user'
  balance: number
  status: 'active' | 'disabled'
}

export interface YyhubAuthResponse {
  access_token: string
  refresh_token?: string
  expires_in?: number
  token_type: string
  user: YyhubUser
}

export interface YyhubTotpResponse {
  requires_2fa: true
  temp_token: string
  user_email_masked?: string
}

export interface YyhubApiKey {
  id: number
  user_id: number
  key: string
  name: string
  group_id: number | null
  status: 'active' | 'inactive' | 'quota_exhausted' | 'expired'
  quota: number
  quota_used: number
  expires_at: string | null
  last_used_at: string | null
}

export interface PublicApiKey {
  id: number
  name: string
  maskedKey: string
  status: YyhubApiKey['status']
  quota: number
  quotaUsed: number
  expiresAt: string | null
  lastUsedAt: string | null
}

export interface SelectedApiKey extends PublicApiKey {
  value: string
}

export interface PublicModel {
  id: string
  displayName: string
}

export interface SessionModels {
  image: PublicModel[]
  agent: PublicModel[]
  loadedAt: number
}

export interface Session {
  id: string
  accessToken: string
  refreshToken: string
  accessExpiresAt: number
  createdAt: number
  lastAccessAt: number
  user: YyhubUser
  selectedKey: SelectedApiKey | null
  models: SessionModels | null
  refreshPromise?: Promise<void>
}
