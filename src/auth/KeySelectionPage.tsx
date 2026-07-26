import { useEffect, useState } from 'react'

import type { BffApiKey } from '../lib/bffApi'
import { useAuth } from './AuthContext'

function formatQuota(key: BffApiKey) {
  if (key.quota === 0) return `已用 $${key.quotaUsed.toFixed(2)} · 不限额`
  return `已用 $${key.quotaUsed.toFixed(2)} / $${key.quota.toFixed(2)}`
}

const STATUS_LABELS: Record<BffApiKey['status'], string> = {
  active: '可用',
  inactive: '已停用',
  quota_exhausted: '额度已用尽',
  expired: '已过期',
}

export default function KeySelectionPage() {
  const { user, listKeys, selectKey, logout } = useAuth()
  const [keys, setKeys] = useState<BffApiKey[]>([])
  const [loading, setLoading] = useState(true)
  const [selectingId, setSelectingId] = useState<number | null>(null)
  const [error, setError] = useState('')

  const loadKeys = async () => {
    setLoading(true)
    setError('')
    try {
      setKeys(await listKeys())
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法读取 API Key 列表')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadKeys()
  }, [])

  const choose = async (key: BffApiKey) => {
    setSelectingId(key.id)
    setError('')
    try {
      await selectKey(key)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'API Key 选择失败')
      await loadKeys()
    } finally {
      setSelectingId(null)
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 px-5 py-10 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <section className="mx-auto w-full max-w-2xl">
        <header className="mb-7 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">选择 API Key</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{user?.email}</p>
          </div>
          <button type="button" onClick={() => void logout()} className="text-sm text-gray-500 hover:text-gray-900 dark:hover:text-gray-100">退出登录</button>
        </header>

        {error && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

        {loading ? (
          <div className="py-16 text-center text-sm text-gray-500">正在读取可用 API Key...</div>
        ) : keys.length ? (
          <div className="divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200 bg-white dark:divide-white/[0.08] dark:border-white/[0.08] dark:bg-gray-900">
            {keys.map((key) => {
              const available = key.status === 'active' && (!key.expiresAt || Date.parse(key.expiresAt) > Date.now()) && (key.quota === 0 || key.quotaUsed < key.quota)
              return (
                <button
                  key={key.id}
                  type="button"
                  disabled={!available || selectingId !== null}
                  onClick={() => void choose(key)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/[0.04]"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{key.name}</span>
                    <span className="mt-1 block font-mono text-xs text-gray-500">{key.maskedKey}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-xs font-medium ${available ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-500'}`}>{STATUS_LABELS[key.status]}</span>
                    <span className="mt-1 block text-xs text-gray-500">{formatQuota(key)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-gray-200 bg-white px-6 py-12 text-center dark:border-white/[0.08] dark:bg-gray-900">
            <p className="font-medium">当前账号没有 API Key</p>
            <p className="mt-2 text-sm text-gray-500">请先前往 YoYoHub 创建，然后返回刷新列表。</p>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between">
          <a href="/bff/go/recharge" className="text-sm text-gray-500 hover:text-gray-900 dark:hover:text-gray-100">余额与 API Key 管理</a>
          <button type="button" onClick={() => void loadKeys()} disabled={loading} className="rounded-md border border-gray-300 px-3 py-2 text-sm hover:bg-white disabled:opacity-50 dark:border-white/[0.12] dark:hover:bg-white/[0.04]">刷新列表</button>
        </div>
      </section>
    </main>
  )
}
