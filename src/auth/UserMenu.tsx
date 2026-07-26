import { useState } from 'react'

import { clearData, exportData } from '../store'
import { useAuth } from './AuthContext'

export default function UserMenu() {
  const { user, selectedKey, models, imageModel, agentModel, setImageModel, setAgentModel, refreshModels, clearSelectedKey, logout } = useAuth()
  const [open, setOpen] = useState(false)

  if (!user || !selectedKey) return null

  const confirmLogout = async () => {
    const confirmed = window.confirm('已生成的图片和任务仅保存在当前浏览器，不会同步到服务器。清理浏览器数据或更换设备后将无法恢复，请确认已导出需要保留的内容。\n\n确定退出登录吗？')
    if (confirmed) await logout()
  }

  const clearAndLogout = async () => {
    if (!window.confirm('此操作会永久删除当前用户在本浏览器中的全部图片、任务和对话，且无法恢复。是否继续？')) return
    if (!window.confirm(`再次确认：只清除账号 ${user.email} 的本机数据并退出登录？`)) return
    await clearData({ clearConfig: true, clearTasks: true })
    localStorage.removeItem(`yoyohub-image:user:${user.id}`)
    localStorage.removeItem(`yoyohub-image:selected-key:${user.id}`)
    localStorage.removeItem(`yoyohub-image:selected-models:${user.id}`)
    await logout()
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-9 items-center gap-2 rounded-md px-2 text-sm hover:bg-gray-100 dark:hover:bg-white/[0.05]"
        aria-label="用户菜单"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-900 text-xs font-semibold text-white dark:bg-white dark:text-gray-950">
          {(user.username || user.email).slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-28 truncate sm:block">{user.username || user.email}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-50 w-64 rounded-lg border border-gray-200 bg-white p-2 shadow-lg dark:border-white/[0.1] dark:bg-gray-900">
          <div className="border-b border-gray-100 px-3 py-2 dark:border-white/[0.08]">
            <p className="truncate text-sm font-medium">{user.email}</p>
            <p className="mt-1 text-xs text-gray-500">余额 ${user.balance.toFixed(2)}</p>
          </div>
          <div className="border-b border-gray-100 px-3 py-2 dark:border-white/[0.08]">
            <p className="truncate text-xs font-medium">{selectedKey.name}</p>
            <p className="mt-1 font-mono text-xs text-gray-500">{selectedKey.maskedKey}</p>
          </div>
          <div className="space-y-2 border-b border-gray-100 px-3 py-3 dark:border-white/[0.08]">
            <label className="block text-xs text-gray-500">
              生图模型
              <select value={imageModel} onChange={(event) => setImageModel(event.target.value)} className="mt-1 block w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-900 dark:border-white/[0.1] dark:bg-gray-950 dark:text-gray-100">
                {models?.image.map((model) => <option key={model.id} value={model.id}>{model.displayName}</option>)}
              </select>
            </label>
            <label className="block text-xs text-gray-500">
              Agent 模型
              <select value={agentModel} onChange={(event) => setAgentModel(event.target.value)} className="mt-1 block w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-900 dark:border-white/[0.1] dark:bg-gray-950 dark:text-gray-100">
                {models?.agent.map((model) => <option key={model.id} value={model.id}>{model.displayName}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => void refreshModels()} className="text-xs text-gray-500 hover:text-gray-900 dark:hover:text-gray-100">刷新模型列表</button>
          </div>
          <a href="/bff/go/recharge" className="block rounded-md px-3 py-2 text-sm hover:bg-gray-100 dark:hover:bg-white/[0.05]">余额与 Key 管理</a>
          <button type="button" onClick={() => void clearSelectedKey()} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-white/[0.05]">切换 API Key</button>
          <button type="button" onClick={() => void exportData({ exportConfig: false, exportTasks: true })} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-white/[0.05]">导出本机图片与任务</button>
          <button type="button" onClick={() => void confirmLogout()} className="block w-full rounded-md px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">退出登录</button>
          <button type="button" onClick={() => void clearAndLogout()} className="block w-full rounded-md px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">退出并清除本机数据</button>
        </div>
      )}
    </div>
  )
}
