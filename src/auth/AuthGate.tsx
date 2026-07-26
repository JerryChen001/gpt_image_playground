import type { ReactNode } from 'react'

import { useAuth } from './AuthContext'
import KeySelectionPage from './KeySelectionPage'
import LoginPage from './LoginPage'

export default function AuthGate({ children }: { children: ReactNode }) {
  const { loading, user, selectedKey, models, modelError, refreshModels, clearSelectedKey } = useAuth()

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 text-sm text-gray-500 dark:bg-gray-950">
        正在恢复会话...
      </main>
    )
  }
  if (!user) return <LoginPage />
  if (!selectedKey) return <KeySelectionPage />
  if (!models) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 px-5 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
        <section className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-6 dark:border-white/[0.08] dark:bg-gray-900">
          <h1 className="text-lg font-semibold">模型列表加载失败</h1>
          <p className="mt-2 text-sm text-gray-500">{modelError || '无法读取当前 API Key 可用的模型，生成入口已停用。'}</p>
          <div className="mt-5 flex gap-3">
            <button type="button" onClick={() => void refreshModels()} className="rounded-md bg-gray-900 px-4 py-2 text-sm text-white dark:bg-white dark:text-gray-950">重试</button>
            <button type="button" onClick={() => void clearSelectedKey()} className="rounded-md border border-gray-300 px-4 py-2 text-sm dark:border-white/[0.12]">重新选择 Key</button>
          </div>
        </section>
      </main>
    )
  }
  return children
}
