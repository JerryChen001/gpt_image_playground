import { useState, type FormEvent } from 'react'

import { useAuth } from './AuthContext'

export default function LoginPage() {
  const { login, login2FA } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [challengeId, setChallengeId] = useState('')
  const [emailMasked, setEmailMasked] = useState('')
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      if (challengeId) {
        await login2FA(challengeId, code)
        return
      }

      const challenge = await login(email, password)
      if (challenge) {
        setChallengeId(challenge.challengeId)
        setEmailMasked(challenge.emailMasked || '')
        setPassword('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 px-5 py-12 text-gray-900 dark:bg-gray-950 dark:text-gray-100 sm:flex sm:items-center sm:justify-center">
      <section className="mx-auto w-full max-w-sm">
        <div className="mb-8">
          <h1 className="text-2xl font-bold">YoYoHub Image</h1>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">使用 YoYoHub 账号继续</p>
        </div>

        <form onSubmit={submit} className="space-y-5 rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-white/[0.08] dark:bg-gray-900">
          {challengeId ? (
            <label className="block">
              <span className="text-sm font-medium">两步验证码</span>
              <span className="mt-1 block text-xs text-gray-500">请输入 {emailMasked || '当前账号'} 的 6 位验证码</span>
              <input
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-white/[0.12] dark:bg-gray-950"
                required
              />
            </label>
          ) : (
            <>
              <label className="block">
                <span className="text-sm font-medium">邮箱</span>
                <input
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-white/[0.12] dark:bg-gray-950"
                  required
                />
              </label>
              <label className="block">
                <span className="text-sm font-medium">密码</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-white/[0.12] dark:bg-gray-950"
                  required
                />
              </label>
            </>
          )}

          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

          <button
            type="submit"
            disabled={submitting || (challengeId ? code.length !== 6 : !email || !password)}
            className="w-full rounded-md bg-gray-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-gray-950 dark:hover:bg-gray-200"
          >
            {submitting ? '正在登录...' : challengeId ? '验证并登录' : '登录'}
          </button>

          {challengeId && (
            <button
              type="button"
              onClick={() => {
                setChallengeId('')
                setCode('')
                setError('')
              }}
              className="w-full text-sm text-gray-500 hover:text-gray-900 dark:hover:text-gray-100"
            >
              返回账号登录
            </button>
          )}
        </form>

        {!challengeId && (
          <nav className="mt-5 flex justify-center gap-5 text-sm text-gray-500">
            <a href="/bff/go/register" className="hover:text-gray-900 dark:hover:text-gray-100">注册账号</a>
            <a href="/bff/go/forgot" className="hover:text-gray-900 dark:hover:text-gray-100">找回密码</a>
          </nav>
        )}
      </section>
    </main>
  )
}
