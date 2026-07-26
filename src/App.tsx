import { useEffect, useState } from 'react'
import { configureStoreForUser, initStore } from './store'
import { useStore } from './store'
import { activateFirstImportedProfile, buildSettingsFromUrlParams, clearUrlSettingParams, hasUrlSettingParams } from './lib/urlSettings'
import { createDefaultOpenAIProfile, isDefaultConfigOnlyEnabled, mergeImportedSettings } from './lib/apiProfiles'
import { configureDatabaseForUser, hasLegacyDatabase, migrateLegacyDatabaseToCurrent } from './lib/db'
import { getCustomProviderConfigUrl, loadCustomProviderSettingsFromUrl } from './lib/customProviderConfigUrl'
import { useDockerApiUrlMigrationNotice } from './hooks/useDockerApiUrlMigrationNotice'
import type { AppSettings } from './types'
import Header from './components/Header'
import SearchBar from './components/SearchBar'
import TaskGrid from './components/TaskGrid'
import AgentWorkspace from './components/AgentWorkspace'
import InputBar from './components/InputBar'
import DetailModal from './components/DetailModal'
import Lightbox from './components/Lightbox'
import SettingsModal from './components/SettingsModal'
import ConfirmDialog from './components/ConfirmDialog'
import Toast from './components/Toast'
import MaskEditorModal from './components/MaskEditorModal'
import ImageContextMenu from './components/ImageContextMenu'
import SupportPromptModal from './components/SupportPromptModal'
import { FavoriteCollectionPickerModal, FavoriteCollectionsView, ManageCollectionsModal } from './components/FavoriteCollections'
import { useGlobalClickSuppression } from './lib/clickSuppression'
import { isManagedBffMode } from './lib/managedBff'
import { useAuth } from './auth/AuthContext'

let customProviderConfigUrlImportStarted = false

function clearAppliedManagedUrlSettings(searchParams: URLSearchParams) {
  if (!hasUrlSettingParams(searchParams)) return
  clearUrlSettingParams(searchParams)
  const nextSearch = searchParams.toString()
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
  window.history.replaceState(null, '', nextUrl)
}

function managedSettings(imageModel: string, agentModel: string, maxAgentCalls: number): Partial<AppSettings> {
  const imageProfile = createDefaultOpenAIProfile({
    id: 'managed-image',
    name: '生图模型',
    apiMode: 'images',
    model: imageModel,
    apiKey: '',
    baseUrl: '',
  })
  const agentProfile = createDefaultOpenAIProfile({
    id: 'managed-agent',
    name: 'Agent 模型',
    apiMode: 'responses',
    model: agentModel,
    apiKey: '',
    baseUrl: '',
    streamImages: true,
  })
  return {
    apiKey: '',
    baseUrl: '',
    model: imageModel,
    apiMode: 'images',
    profiles: [imageProfile, agentProfile],
    activeProfileId: imageProfile.id,
    providerOrder: ['openai'],
    customProviders: [],
    agentApiConfigMode: 'native',
    agentTextProfileId: agentProfile.id,
    agentImageProfileId: imageProfile.id,
    agentMaxToolRounds: maxAgentCalls,
  }
}

async function migrateLegacyDataIfConfirmed(userId: number) {
  const legacyStorage = localStorage.getItem('gpt-image-playground')
  const ownerKey = 'yoyohub-image:legacy-migration-owner'
  const completeKey = 'yoyohub-image:legacy-migration-complete'
  const owner = localStorage.getItem(ownerKey)
  if (owner && owner !== String(userId)) return
  if (localStorage.getItem(completeKey) === String(userId)) return
  const hasLegacy = await hasLegacyDatabase()
  if (!hasLegacy && !legacyStorage) return
  if (!window.confirm('检测到升级前的本机图片、任务或对话。是否将这些业务数据迁移到当前账号？旧 API 配置和密钥不会迁移。')) return
  localStorage.setItem(ownerKey, String(userId))
  let legacyConversations: unknown[] = []
  try {
    const parsed = JSON.parse(legacyStorage || '{}') as { state?: { agentConversations?: unknown } }
    if (Array.isArray(parsed.state?.agentConversations)) legacyConversations = parsed.state.agentConversations
  } catch {
    legacyConversations = []
  }
  await migrateLegacyDatabaseToCurrent(legacyConversations as Parameters<typeof migrateLegacyDatabaseToCurrent>[0])
  localStorage.setItem(completeKey, String(userId))
  localStorage.removeItem('gpt-image-playground')
}

export default function App() {
  const { user, imageModel, agentModel, config } = useAuth()
  const [readyUserId, setReadyUserId] = useState<number | null>(null)
  const [dataLoadError, setDataLoadError] = useState('')
  const setSettings = useStore((s) => s.setSettings)
  const appMode = useStore((s) => s.appMode)
  const filterFavorite = useStore((s) => s.filterFavorite)
  const activeFavoriteCollectionId = useStore((s) => s.activeFavoriteCollectionId)
  useDockerApiUrlMigrationNotice()
  useGlobalClickSuppression()

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search)
    if (isManagedBffMode()) {
      if (!user) return
      let disposed = false
      setReadyUserId(null)
      setDataLoadError('')
      configureDatabaseForUser(user.id)
      clearAppliedManagedUrlSettings(searchParams)
      void migrateLegacyDataIfConfirmed(user.id).then(() => configureStoreForUser(user.id)).then(() => {
        useStore.getState().setSettings(managedSettings(imageModel, agentModel, config?.maxAgentImageCallsPerTurn || 6))
        return initStore()
      }).then(() => {
        if (!disposed) setReadyUserId(user.id)
      }).catch((error) => {
        if (!disposed) setDataLoadError(error instanceof Error ? error.message : '本地数据加载失败')
      })
      return () => {
        disposed = true
      }
    }
    const customProviderConfigUrl = getCustomProviderConfigUrl()
    const defaultConfigOnly = isDefaultConfigOnlyEnabled()

    const applyUrlSettings = (baseSettings: Partial<AppSettings>) => {
      const nextSettings = buildSettingsFromUrlParams(baseSettings, searchParams)
      return Object.keys(nextSettings).length ? nextSettings : baseSettings
    }

    const clearAppliedUrlSettings = () => {
      if (!hasUrlSettingParams(searchParams)) return

      clearUrlSettingParams(searchParams)

      const nextSearch = searchParams.toString()
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      window.history.replaceState(null, '', nextUrl)
    }

    if (customProviderConfigUrl && defaultConfigOnly && !customProviderConfigUrlImportStarted) {
      customProviderConfigUrlImportStarted = true
      void loadCustomProviderSettingsFromUrl(customProviderConfigUrl)
        .then((importedSettings) => {
          const state = useStore.getState()
          const baseSettings = importedSettings
            ? activateFirstImportedProfile(mergeImportedSettings(state.settings, importedSettings), importedSettings)
            : state.settings
          state.setSettings(applyUrlSettings(baseSettings))
          clearAppliedUrlSettings()
        })
        .catch((error) => {
          console.warn('Failed to import custom provider config URL:', error)
          const state = useStore.getState()
          state.setSettings(applyUrlSettings(state.settings))
          clearAppliedUrlSettings()
        })

      initStore()
      return
    }

    const nextSettings = buildSettingsFromUrlParams(useStore.getState().settings, searchParams)

    setSettings(nextSettings)

    clearAppliedUrlSettings()

    if (customProviderConfigUrl && !customProviderConfigUrlImportStarted) {
      customProviderConfigUrlImportStarted = true
      void loadCustomProviderSettingsFromUrl(customProviderConfigUrl)
        .then((importedSettings) => {
          if (!importedSettings) return
          const state = useStore.getState()
          state.setSettings(mergeImportedSettings(state.settings, importedSettings))
        })
        .catch((error) => {
          console.warn('Failed to import custom provider config URL:', error)
        })
    }

    initStore()
  }, [setSettings, user?.id])

  useEffect(() => {
    if (!isManagedBffMode() || !user || readyUserId !== user.id || !imageModel || !agentModel) return
    useStore.getState().setSettings(managedSettings(imageModel, agentModel, config?.maxAgentImageCallsPerTurn || 6))
  }, [agentModel, config?.maxAgentImageCallsPerTurn, imageModel, readyUserId, user])

  useEffect(() => {
    const preventPageImageDrag = (e: DragEvent) => {
      if ((e.target as HTMLElement | null)?.closest('img')) {
        e.preventDefault()
      }
    }

    document.addEventListener('dragstart', preventPageImageDrag)
    return () => document.removeEventListener('dragstart', preventPageImageDrag)
  }, [])

  if (isManagedBffMode() && (!user || readyUserId !== user.id)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 px-5 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
        <section className="w-full max-w-md text-center">
          <h1 className="text-base font-semibold">正在加载当前账号的本地数据</h1>
          <p className="mt-2 text-sm text-gray-500">完成账号数据隔离后才会显示画廊和 Agent。</p>
          {dataLoadError && (
            <div className="mt-5">
              <p className="text-sm text-red-600 dark:text-red-400">{dataLoadError}</p>
              <button type="button" onClick={() => window.location.reload()} className="mt-3 rounded-md bg-gray-900 px-4 py-2 text-sm text-white dark:bg-white dark:text-gray-950">重新加载</button>
            </div>
          )}
        </section>
      </main>
    )
  }

  return (
    <>
      <Header />
      {appMode === 'agent' ? (
        <AgentWorkspace />
      ) : (
        <main data-home-main data-drag-select-surface className="pb-48">
          <div className="safe-area-x max-w-7xl mx-auto">
            <SearchBar />
            {filterFavorite && !activeFavoriteCollectionId ? <FavoriteCollectionsView /> : <TaskGrid />}
          </div>
        </main>
      )}
      <InputBar />
      <DetailModal />
      <Lightbox />
      <SettingsModal />
      <ConfirmDialog />
      <SupportPromptModal />
      <FavoriteCollectionPickerModal />
      <ManageCollectionsModal />
      <Toast />
      <MaskEditorModal />
      <ImageContextMenu />
    </>
  )
}
