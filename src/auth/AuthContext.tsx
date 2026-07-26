import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { BffError, clearBffKey, getBffConfig, getBffModels, getBffSession, listBffKeys, loginBff, loginBff2FA, logoutBff, refreshBffModels, selectBffKey, type BffApiKey, type BffLogin2FARequired, type BffModels, type BffPublicConfig, type BffUser } from '../lib/bffApi'
import { stopActiveStoreOperations } from '../store'

const REMEMBERED_KEY_STORAGE = 'yoyohub-image:selected-key'
const REMEMBERED_MODELS_STORAGE = 'yoyohub-image:selected-models'

interface RememberedKey {
  userId: number
  id: number
  name: string
  maskedKey: string
}

interface AuthContextValue {
  loading: boolean
  user: BffUser | null
  selectedKey: BffApiKey | null
  models: BffModels | null
  modelError: string
  config: BffPublicConfig | null
  imageModel: string
  agentModel: string
  login: (email: string, password: string) => Promise<BffLogin2FARequired | null>
  login2FA: (challengeId: string, code: string) => Promise<void>
  logout: () => Promise<void>
  listKeys: () => Promise<BffApiKey[]>
  selectKey: (key: BffApiKey) => Promise<void>
  clearSelectedKey: () => Promise<void>
  refreshModels: () => Promise<void>
  setImageModel: (model: string) => void
  setAgentModel: (model: string) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function readRememberedKey(userId: number): RememberedKey | null {
  try {
    const value = JSON.parse(localStorage.getItem(`${REMEMBERED_KEY_STORAGE}:${userId}`) || localStorage.getItem(REMEMBERED_KEY_STORAGE) || 'null') as Partial<RememberedKey> | null
    if (!value || value.userId !== userId || !Number.isSafeInteger(value.id)) return null
    if (typeof value.name !== 'string' || typeof value.maskedKey !== 'string') return null
    return value as RememberedKey
  } catch {
    return null
  }
}

function rememberKey(userId: number, key: BffApiKey) {
  const value: RememberedKey = {
    userId,
    id: key.id,
    name: key.name,
    maskedKey: key.maskedKey,
  }
  localStorage.setItem(`${REMEMBERED_KEY_STORAGE}:${userId}`, JSON.stringify(value))
  localStorage.removeItem(REMEMBERED_KEY_STORAGE)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [user, setUser] = useState<BffUser | null>(null)
  const [selectedKey, setSelectedKey] = useState<BffApiKey | null>(null)
  const [models, setModels] = useState<BffModels | null>(null)
  const [modelError, setModelError] = useState('')
  const [config, setConfig] = useState<BffPublicConfig | null>(null)
  const [imageModel, setImageModelState] = useState('')
  const [agentModel, setAgentModelState] = useState('')
  const configRef = useRef<BffPublicConfig | null>(null)
  const invalidatingRef = useRef(false)

  const applyModels = useCallback((userId: number, nextModels: BffModels, nextConfig?: BffPublicConfig | null) => {
    const defaults = nextConfig || configRef.current
    let remembered: { userId?: number; image?: string; agent?: string } = {}
    try {
      remembered = JSON.parse(localStorage.getItem(`${REMEMBERED_MODELS_STORAGE}:${userId}`) || '{}')
    } catch {
      remembered = {}
    }
    const rememberedForUser = remembered.userId === userId ? remembered : {}
    const nextImage = nextModels.image.some((model) => model.id === rememberedForUser.image)
      ? rememberedForUser.image!
      : nextModels.image.find((model) => model.id === defaults?.defaultImageModel)?.id || nextModels.image[0]?.id || ''
    const nextAgent = nextModels.agent.some((model) => model.id === rememberedForUser.agent)
      ? rememberedForUser.agent!
      : nextModels.agent.find((model) => model.id === defaults?.defaultAgentModel)?.id || nextModels.agent[0]?.id || ''
    setModels(nextModels)
    setImageModelState(nextImage)
    setAgentModelState(nextAgent)
    setModelError(nextImage && nextAgent ? '' : '当前 API Key 没有可用的生图或 Agent 模型')
    localStorage.setItem(`${REMEMBERED_MODELS_STORAGE}:${userId}`, JSON.stringify({ userId, image: nextImage, agent: nextAgent }))
  }, [])

  const applySession = useCallback(async (session: Awaited<ReturnType<typeof getBffSession>>) => {
    if (!session.authenticated || !session.user) {
      setUser(null)
      setSelectedKey(null)
      setModels(null)
      return
    }

    setUser(session.user)
    if (session.selectedKey) {
      setSelectedKey(session.selectedKey)
      rememberKey(session.user.id, session.selectedKey)
      try {
        applyModels(session.user.id, await getBffModels())
      } catch (error) {
        setModels(null)
        setModelError(error instanceof Error ? error.message : '模型列表加载失败')
      }
      return
    }

    const remembered = readRememberedKey(session.user.id)
    if (!remembered) {
      setSelectedKey(null)
      return
    }

    try {
      const restored = await selectBffKey(remembered.id)
      setSelectedKey(restored.selectedKey)
      rememberKey(session.user.id, restored.selectedKey)
      if (restored.models) applyModels(session.user.id, restored.models)
      else setModelError(restored.modelError || '模型列表加载失败')
    } catch {
      localStorage.removeItem(`${REMEMBERED_KEY_STORAGE}:${session.user.id}`)
      setSelectedKey(null)
    }
  }, [applyModels])

  useEffect(() => {
    void getBffConfig()
      .then((value) => {
        configRef.current = value
        setConfig(value)
        return getBffSession().then((session) => applySession(session))
      })
      .catch(() => {
        setUser(null)
        setSelectedKey(null)
      })
      .finally(() => setLoading(false))
  }, [applySession])

  useEffect(() => {
    const handleInvalidKey = () => {
      if (invalidatingRef.current) return
      invalidatingRef.current = true
      setLoading(true)
      void stopActiveStoreOperations().finally(() => {
        if (user) localStorage.removeItem(`${REMEMBERED_KEY_STORAGE}:${user.id}`)
        setSelectedKey(null)
        setModels(null)
        setLoading(false)
        invalidatingRef.current = false
      })
    }
    const handleInvalidSession = () => {
      if (invalidatingRef.current) return
      invalidatingRef.current = true
      setLoading(true)
      void stopActiveStoreOperations().finally(() => {
        setUser(null)
        setSelectedKey(null)
        setModels(null)
        setLoading(false)
        invalidatingRef.current = false
      })
    }
    window.addEventListener('yoyohub:key-invalid', handleInvalidKey)
    window.addEventListener('yoyohub:session-invalid', handleInvalidSession)
    return () => {
      window.removeEventListener('yoyohub:key-invalid', handleInvalidKey)
      window.removeEventListener('yoyohub:session-invalid', handleInvalidSession)
    }
  }, [user])

  const login = useCallback(async (email: string, password: string) => {
    const result = await loginBff(email, password)
    if ('requires2FA' in result) return result
    await applySession(result)
    return null
  }, [applySession])

  const login2FA = useCallback(async (challengeId: string, code: string) => {
    await applySession(await loginBff2FA(challengeId, code))
  }, [applySession])

  const logout = useCallback(async () => {
    setLoading(true)
    try {
      await stopActiveStoreOperations()
      await logoutBff()
    } finally {
      setUser(null)
      setSelectedKey(null)
      setModels(null)
      setLoading(false)
    }
  }, [])

  const listKeys = useCallback(async () => {
    const result = await listBffKeys()
    return result.items
  }, [])

  const selectKey = useCallback(async (key: BffApiKey) => {
    if (!user) throw new BffError('请重新登录', 401, 'SESSION_REQUIRED')
    const result = await selectBffKey(key.id)
    setSelectedKey(result.selectedKey)
    rememberKey(user.id, result.selectedKey)
    if (result.models) applyModels(user.id, result.models)
    else {
      setModels(null)
      setModelError(result.modelError || '模型列表加载失败')
    }
  }, [applyModels, user])

  const clearSelectedKey = useCallback(async () => {
    await clearBffKey()
    if (user) localStorage.removeItem(`${REMEMBERED_KEY_STORAGE}:${user.id}`)
    setSelectedKey(null)
    setModels(null)
  }, [user])

  const refreshModels = useCallback(async () => {
    if (!user) throw new BffError('请重新登录', 401, 'SESSION_REQUIRED')
    setModelError('')
    try {
      applyModels(user.id, await refreshBffModels())
    } catch (error) {
      setModels(null)
      setModelError(error instanceof Error ? error.message : '模型列表加载失败')
      throw error
    }
  }, [applyModels, user])

  const rememberModelSelection = useCallback((image: string, agent: string) => {
    if (user) localStorage.setItem(`${REMEMBERED_MODELS_STORAGE}:${user.id}`, JSON.stringify({ userId: user.id, image, agent }))
  }, [user])

  const setImageModel = useCallback((model: string) => {
    if (!models?.image.some((item) => item.id === model)) return
    setImageModelState(model)
    rememberModelSelection(model, agentModel)
  }, [agentModel, models, rememberModelSelection])

  const setAgentModel = useCallback((model: string) => {
    if (!models?.agent.some((item) => item.id === model)) return
    setAgentModelState(model)
    rememberModelSelection(imageModel, model)
  }, [imageModel, models, rememberModelSelection])

  const value = useMemo<AuthContextValue>(() => ({
    loading,
    user,
    selectedKey,
    models,
    modelError,
    config,
    imageModel,
    agentModel,
    login,
    login2FA,
    logout,
    listKeys,
    selectKey,
    clearSelectedKey,
    refreshModels,
    setImageModel,
    setAgentModel,
  }), [agentModel, clearSelectedKey, config, imageModel, listKeys, loading, login, login2FA, logout, modelError, models, refreshModels, selectKey, selectedKey, setAgentModel, setImageModel, user])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
