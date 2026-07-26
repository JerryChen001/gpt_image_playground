import { createHash, randomBytes } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'

import { config, getPublicConfig } from './config.js'
import { RequestLimiter } from './requestLimiter.js'
import { validateResponsesBody } from './requestValidation.js'
import { SESSION_COOKIE, SessionStore } from './sessionStore.js'
import type { Session, YyhubApiKey, YyhubAuthResponse } from './types.js'
import { toPublicApiKey, YyhubClient, YyhubError } from './yyhubClient.js'

declare module 'fastify' {
  interface FastifyRequest {
    yyhubSession?: Session
  }
}

const { host, port } = config
const yyhubPublicUrl = config.yyhubPublicUrl
const configuredAppOrigin = config.appOrigin
const secureCookie = configuredAppOrigin.startsWith('https://')
const sessions = new SessionStore(config.maxSessionsTotal, config.maxSessionsPerUser)
const yyhub = new YyhubClient(config.yyhubBaseUrl)
const challenges = new Map<string, { tempToken: string; expiresAt: number; attempts: number; ip: string }>()
const loginAttemptsByAccount = new Map<string, { count: number; resetAt: number }>()
const loginAttemptsByIp = new Map<string, { count: number; resetAt: number }>()
const modelLimiter = new RequestLimiter(config.maxModelRequestsPerMinute, config.maxConcurrentModelRequests)
const maxImageFileSizeBytes = config.maxImageFileSizeMb * 1024 * 1024
const maxJsonBodyBytes = Math.ceil((config.maxInputImages + 1) * maxImageFileSizeBytes * 4 / 3)
  + config.maxAgentImagePromptLength * 8
  + 1024 * 1024
const maxMultipartBodyBytes = (config.maxInputImages + 1) * maxImageFileSizeBytes + 1024 * 1024
const app = Fastify({
  trustProxy: config.trustProxyHops,
  bodyLimit: 64 * 1024,
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie', 'body.password', 'body.totpCode'],
  },
})

await app.register(cookie)
await app.register(multipart, {
  limits: {
    fileSize: maxImageFileSizeBytes,
    files: config.maxInputImages + 1,
    fields: 30,
    parts: 40,
  },
})

app.addHook('onRequest', async (request, reply) => {
  const path = request.url.split('?')[0]
  const openaiBodyLimits: Record<string, number> = {
    '/bff/openai/v1/images/generations': 64 * 1024,
    '/bff/openai/v1/images/edits': maxMultipartBodyBytes,
    '/bff/openai/v1/responses': maxJsonBodyBytes,
  }
  const openaiBodyLimit = openaiBodyLimits[path]
  if (openaiBodyLimit) {
    if (!assertSameOrigin(request, reply)) return
    const session = getSession(request, reply)
    if (!session) return
    if (!session.selectedKey) {
      return reply.code(409).send({ code: 'KEY_RESELECT_REQUIRED', message: '请先选择 API Key' })
    }
    if (!session.models) {
      return reply.code(409).send({ code: 'MODEL_LIST_REQUIRED', message: '模型列表尚未加载，请重试' })
    }
    const permit = acquireModelRequest(session, reply)
    if (!permit) return
    request.yyhubSession = session
    reply.raw.once('finish', permit.release)
    reply.raw.once('close', permit.release)
    const contentLength = Number(request.headers['content-length'] || 0)
    if (contentLength > openaiBodyLimit) {
      return reply.code(413).send({ code: 'PAYLOAD_TOO_LARGE', message: '请求内容超过服务端限制' })
    }
    return
  }
  const contentLength = Number(request.headers['content-length'] || 0)
  if (contentLength > 64 * 1024) {
    return reply.code(413).send({ code: 'PAYLOAD_TOO_LARGE', message: '请求内容过大' })
  }
})

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof YyhubError) {
    return reply.code(error.status >= 400 ? error.status : 502).send({
      code: error.code,
      message: error.message,
      reason: error.reason,
    })
  }
  app.log.error(error)
  return reply.code(500).send({ code: 'INTERNAL_ERROR', message: '服务暂时不可用' })
}

function setSessionCookie(reply: FastifyReply, sessionId: string) {
  reply.setCookie(SESSION_COOKIE, sessionId, {
    path: '/',
    httpOnly: true,
    secure: secureCookie,
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60,
  })
}

function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, {
    path: '/',
    httpOnly: true,
    secure: secureCookie,
    sameSite: 'strict',
  })
}

function getExpectedOrigin(request: FastifyRequest) {
  if (configuredAppOrigin) return configuredAppOrigin
  const proto = request.headers['x-forwarded-proto'] || request.protocol
  const hostHeader = request.headers['x-forwarded-host'] || request.headers.host
  return `${proto}://${hostHeader}`
}

function assertSameOrigin(request: FastifyRequest, reply: FastifyReply) {
  const origin = request.headers.origin?.replace(/\/+$/, '')
  if (!origin || origin !== getExpectedOrigin(request)) {
    reply.code(403).send({ code: 'INVALID_ORIGIN', message: '请求来源无效' })
    return false
  }
  return true
}

function loginAccountKey(request: FastifyRequest) {
  const email = typeof (request.body as { email?: unknown } | undefined)?.email === 'string'
    ? (request.body as { email: string }).email.trim().toLowerCase()
    : ''
  return createHash('sha256').update(email).digest('hex')
}

function consumeLoginAttempt(
  attempts: Map<string, { count: number; resetAt: number }>,
  key: string,
  maxAttempts: number,
) {
  const attempt = attempts.get(key)
  const now = Date.now()
  if (!attempt || attempt.resetAt <= Date.now()) {
    attempts.set(key, { count: 1, resetAt: now + config.loginAttemptWindowSeconds * 1000 })
    return 0
  }
  if (attempt.count >= maxAttempts) return Math.max(1, Math.ceil((attempt.resetAt - now) / 1000))
  attempt.count += 1
  return 0
}

function assertLoginAllowed(request: FastifyRequest, reply: FastifyReply) {
  const accountRetryAfter = consumeLoginAttempt(
    loginAttemptsByAccount,
    loginAccountKey(request),
    config.maxLoginAttemptsPerAccount,
  )
  const ipRetryAfter = consumeLoginAttempt(loginAttemptsByIp, request.ip, config.maxLoginAttemptsPerIp)
  const retryAfter = Math.max(accountRetryAfter, ipRetryAfter)
  if (retryAfter > 0) {
    reply.header('Retry-After', retryAfter)
    reply.code(429).send({ code: 'LOGIN_RATE_LIMITED', message: '登录尝试过于频繁，请稍后再试' })
    return false
  }
  return true
}

function assertChallengeCapacity(request: FastifyRequest, reply: FastifyReply) {
  const now = Date.now()
  for (const [id, challenge] of challenges) {
    if (challenge.expiresAt <= now) challenges.delete(id)
  }
  const challengesForIp = [...challenges.values()].filter((challenge) => challenge.ip === request.ip).length
  if (challenges.size < config.max2FAChallengesTotal && challengesForIp < config.max2FAChallengesPerIp) return true
  reply.code(429).send({ code: 'LOGIN_RATE_LIMITED', message: '双重验证请求过于频繁，请稍后再试' })
  return false
}

function getSession(request: FastifyRequest, reply: FastifyReply) {
  const session = sessions.get(request.cookies[SESSION_COOKIE])
  if (session) return session
  clearSessionCookie(reply)
  reply.code(401).send({ code: 'SESSION_REQUIRED', message: '请重新登录' })
  return null
}

async function ensureAccessToken(session: Session) {
  if (session.accessExpiresAt - Date.now() > 60_000) return session.accessToken
  if (!session.refreshToken) throw new YyhubError('登录已过期，请重新登录', 401, 'SESSION_EXPIRED')

  if (!session.refreshPromise) {
    session.refreshPromise = yyhub.refresh(session.refreshToken)
      .then((tokens) => {
        session.accessToken = tokens.access_token
        session.refreshToken = tokens.refresh_token || session.refreshToken
        session.accessExpiresAt = Date.now() + (tokens.expires_in ?? 900) * 1000
      })
      .finally(() => {
        delete session.refreshPromise
      })
  }
  await session.refreshPromise
  return session.accessToken
}

function isSelectableKey(key: YyhubApiKey) {
  if (key.status !== 'active') return false
  if (key.expires_at && Date.parse(key.expires_at) <= Date.now()) return false
  return key.quota === 0 || key.quota_used < key.quota
}

function publicSession(session: Session) {
  return {
    authenticated: true,
    user: session.user,
    selectedKey: session.selectedKey ? {
      id: session.selectedKey.id,
      name: session.selectedKey.name,
      maskedKey: session.selectedKey.maskedKey,
      status: session.selectedKey.status,
      quota: session.selectedKey.quota,
      quotaUsed: session.selectedKey.quotaUsed,
      expiresAt: session.selectedKey.expiresAt,
      lastUsedAt: session.selectedKey.lastUsedAt,
    } : null,
  }
}

async function loadModels(session: Session) {
  if (!session.selectedKey) throw new YyhubError('请先选择 API Key', 409, 'KEY_RESELECT_REQUIRED')
  const models = await yyhub.listModels(session.selectedKey.value)
  session.models = {
    image: models.filter((model) => config.imageModelPrefixes.some((prefix) => model.id.startsWith(prefix))),
    agent: models.filter((model) => config.agentModelPrefixes.some((prefix) => model.id.startsWith(prefix))),
    loadedAt: Date.now(),
  }
  return session.models
}

app.get('/bff/health', async () => ({ status: 'ok' }))
app.get('/bff/config', async () => getPublicConfig())

app.get('/bff/session', async (request, reply) => {
  const session = sessions.get(request.cookies[SESSION_COOKIE])
  if (!session) return { authenticated: false, user: null, selectedKey: null }

  try {
    const token = await ensureAccessToken(session)
    session.user = await yyhub.getCurrentUser(token)
    return publicSession(session)
  } catch (error) {
    sessions.delete(session.id)
    clearSessionCookie(reply)
    return sendError(reply, error)
  }
})

app.post<{ Body: { email?: string; password?: string; turnstileToken?: string } }>('/bff/auth/login', async (request, reply) => {
  if (!assertSameOrigin(request, reply)) return
  if (!assertLoginAllowed(request, reply)) return
  const email = request.body?.email?.trim() || ''
  const password = request.body?.password || ''
  if (!email || !password) return reply.code(400).send({ code: 'INVALID_LOGIN', message: '请输入邮箱和密码' })

  try {
    const result = await yyhub.login(email, password, request.body.turnstileToken)
    if ('requires_2fa' in result && result.requires_2fa) {
      if (!assertChallengeCapacity(request, reply)) return
      const challengeId = randomBytes(24).toString('base64url')
      challenges.set(challengeId, {
        tempToken: result.temp_token,
        expiresAt: Date.now() + 5 * 60 * 1000,
        attempts: 0,
        ip: request.ip,
      })
      return { requires2FA: true, challengeId, emailMasked: result.user_email_masked }
    }

    sessions.delete(request.cookies[SESSION_COOKIE])
    const session = sessions.create(result as YyhubAuthResponse)
    setSessionCookie(reply, session.id)
    return publicSession(session)
  } catch (error) {
    return sendError(reply, error)
  }
})

app.post<{ Body: { challengeId?: string; code?: string } }>('/bff/auth/login/2fa', async (request, reply) => {
  if (!assertSameOrigin(request, reply)) return
  const challenge = request.body?.challengeId ? challenges.get(request.body.challengeId) : null
  const code = request.body?.code?.trim() || ''
  if (!challenge || challenge.ip !== request.ip || challenge.expiresAt <= Date.now() || !/^\d{6}$/.test(code)) {
    return reply.code(400).send({ code: 'INVALID_2FA', message: '验证码无效或已过期' })
  }
  challenge.attempts += 1
  if (challenge.attempts > config.max2FAAttemptsPerChallenge) {
    challenges.delete(request.body.challengeId!)
    return reply.code(429).send({ code: 'INVALID_2FA', message: '验证码尝试次数过多，请重新登录' })
  }

  try {
    const auth = await yyhub.login2FA(challenge.tempToken, code)
    challenges.delete(request.body.challengeId!)
    sessions.delete(request.cookies[SESSION_COOKIE])
    const session = sessions.create(auth)
    setSessionCookie(reply, session.id)
    return publicSession(session)
  } catch (error) {
    return sendError(reply, error)
  }
})

app.post('/bff/auth/logout', async (request, reply) => {
  if (!assertSameOrigin(request, reply)) return
  sessions.delete(request.cookies[SESSION_COOKIE])
  clearSessionCookie(reply)
  return { success: true }
})

app.get('/bff/keys', async (request, reply) => {
  const session = getSession(request, reply)
  if (!session) return

  try {
    const result = await yyhub.listKeys(await ensureAccessToken(session))
    return {
      items: result.items.map(toPublicApiKey),
      total: result.total,
    }
  } catch (error) {
    return sendError(reply, error)
  }
})

app.post<{ Body: { keyId?: number } }>('/bff/keys/select', async (request, reply) => {
  if (!assertSameOrigin(request, reply)) return
  const session = getSession(request, reply)
  if (!session) return
  const keyId = Number(request.body?.keyId)
  if (!Number.isSafeInteger(keyId) || keyId <= 0) {
    return reply.code(400).send({ code: 'INVALID_KEY_ID', message: '请选择有效的 API Key' })
  }

  try {
    const key = await yyhub.getKey(await ensureAccessToken(session), keyId)
    if (key.user_id !== session.user.id || !isSelectableKey(key)) {
      return reply.code(409).send({ code: 'KEY_RESELECT_REQUIRED', message: '该 API Key 当前不可用，请重新选择' })
    }
    session.selectedKey = { ...toPublicApiKey(key), value: key.key }
    session.models = null
    try {
      return { selectedKey: toPublicApiKey(key), models: await loadModels(session), modelError: null }
    } catch (error) {
      const message = error instanceof Error ? error.message : '模型列表加载失败'
      return { selectedKey: toPublicApiKey(key), models: null, modelError: message }
    }
  } catch (error) {
    return sendError(reply, error)
  }
})

app.post('/bff/keys/clear', async (request, reply) => {
  if (!assertSameOrigin(request, reply)) return
  const session = getSession(request, reply)
  if (!session) return
  session.selectedKey = null
  session.models = null
  return { success: true }
})

app.get('/bff/models', async (request, reply) => {
  const session = getSession(request, reply)
  if (!session) return
  try {
    return session.models || await loadModels(session)
  } catch (error) {
    return sendError(reply, error)
  }
})

app.post('/bff/models/refresh', async (request, reply) => {
  if (!assertSameOrigin(request, reply)) return
  const session = getSession(request, reply)
  if (!session) return
  session.models = null
  try {
    return await loadModels(session)
  } catch (error) {
    return sendError(reply, error)
  }
})

app.get<{ Params: { target: string } }>('/bff/go/:target', async (request, reply) => {
  const paths: Record<string, string> = {
    register: process.env.YYHUB_REGISTER_PATH || '/register',
    forgot: process.env.YYHUB_FORGOT_PASSWORD_PATH || '/forgot-password',
    recharge: process.env.YYHUB_RECHARGE_PATH || '/user/billing',
  }
  const path = paths[request.params.target]
  if (!path) return reply.code(404).send({ code: 'NOT_FOUND', message: '页面不存在' })
  return reply.redirect(`${yyhubPublicUrl}${path.startsWith('/') ? path : `/${path}`}`)
})

type JsonBody = Record<string, unknown>

function assertModelSession(request: FastifyRequest, reply: FastifyReply) {
  const session = request.yyhubSession || getSession(request, reply)
  if (!session) return null
  if (!session.selectedKey) {
    reply.code(409).send({ code: 'KEY_RESELECT_REQUIRED', message: '请先选择 API Key' })
    return null
  }
  if (!session.models) {
    reply.code(409).send({ code: 'MODEL_LIST_REQUIRED', message: '模型列表尚未加载，请重试' })
    return null
  }
  return session
}

function assertModel(body: JsonBody, session: Session, category: 'image' | 'agent', reply: FastifyReply) {
  const model = body.model
  if (typeof model !== 'string' || !session.models?.[category].some((item) => item.id === model)) {
    reply.code(400).send({ code: 'INVALID_MODEL', message: '所选模型不可用，请重新选择' })
    return false
  }
  return true
}

function assertOutputCount(body: JsonBody, reply: FastifyReply) {
  const count = body.n === undefined ? 1 : Number(body.n)
  if (!Number.isSafeInteger(count) || count < 1 || count > config.maxOutputImagesPerRequest) {
    reply.code(400).send({
      code: 'INVALID_OUTPUT_COUNT',
      message: `每次最多生成 ${config.maxOutputImagesPerRequest} 张图片`,
    })
    return false
  }
  return true
}

function countPromptCharacters(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((total, item) => total + countPromptCharacters(item), 0)
  if (!value || typeof value !== 'object') return 0
  return Object.entries(value as Record<string, unknown>).reduce((total, [key, item]) => {
    if (key === 'image_url') return total
    if ((key === 'text' || key === 'prompt') && typeof item === 'string') return total + item.length
    return total + countPromptCharacters(item)
  }, 0)
}

function assertPromptLength(body: JsonBody, reply: FastifyReply) {
  const length = typeof body.prompt === 'string' ? body.prompt.length : countPromptCharacters(body.input)
  if (length > config.maxAgentImagePromptLength) {
    reply.code(400).send({ code: 'PROMPT_TOO_LONG', message: '提示词内容过长' })
    return false
  }
  return true
}

function acquireModelRequest(session: Session, reply: FastifyReply) {
  const key = `${session.user.id}:${session.selectedKey!.id}`
  const permit = modelLimiter.acquire(key)
  if (!permit.allowed) {
    reply.header('Retry-After', permit.retryAfter)
    reply.code(429).send({
      code: permit.code,
      message: permit.code === 'MODEL_RATE_LIMITED' ? '请求过于频繁，请稍后重试' : '并发请求过多，请等待当前任务完成',
    })
    return null
  }
  return permit
}

async function forwardUpstream(
  path: string,
  session: Session,
  reply: FastifyReply,
  body: BodyInit,
  contentType?: string,
) {
  try {
    const response = await fetch(`${config.yyhubBaseUrl}/v1/${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${session.selectedKey!.value}`,
        ...(contentType ? { 'Content-Type': contentType } : {}),
      },
      body,
      signal: AbortSignal.timeout(650_000),
    })
    if (response.status === 401) {
      session.selectedKey = null
      session.models = null
    }
    reply.code(response.status)
    const responseType = response.headers.get('content-type')
    if (responseType) reply.header('Content-Type', responseType)
    reply.header('Cache-Control', 'no-store')
    if (!response.body) {
      return reply.send()
    }
    const upstreamBody = response.body as unknown as AsyncIterable<Uint8Array>
    async function* streamResponse() {
      for await (const chunk of upstreamBody) yield chunk
    }
    return reply.send(Readable.from(streamResponse()))
  } catch (error) {
    throw error
  }
}

app.post<{ Body: JsonBody }>('/bff/openai/v1/images/generations', async (request, reply) => {
  const session = assertModelSession(request, reply)
  if (!session) return
  if (!assertModel(request.body, session, 'image', reply)) return
  if (!assertOutputCount(request.body, reply) || !assertPromptLength(request.body, reply)) return
  return forwardUpstream('images/generations', session, reply, JSON.stringify(request.body), 'application/json')
})

app.post<{ Body: JsonBody }>('/bff/openai/v1/responses', { bodyLimit: maxJsonBodyBytes }, async (request, reply) => {
  const session = assertModelSession(request, reply)
  if (!session) return
  if (!assertModel(request.body, session, 'agent', reply)) return
  const validationError = validateResponsesBody(request.body, {
    maxInputImages: config.maxInputImages,
    maxImageFileSizeBytes,
    maxPromptCharacters: config.maxAgentImagePromptLength,
  })
  if (validationError) return reply.code(validationError.status).send(validationError)
  return forwardUpstream('responses', session, reply, JSON.stringify(request.body), 'application/json')
})

app.post('/bff/openai/v1/images/edits', { bodyLimit: maxMultipartBodyBytes }, async (request, reply) => {
  const session = assertModelSession(request, reply)
  if (!session) return
  const tempDirectory = await mkdtemp(join(tmpdir(), 'yoyohub-image-'))
  const form = new FormData()
  const files: Array<{ field: string; path: string; filename: string; mimetype: string }> = []
  const fields: JsonBody = {}
  let imageCount = 0
  let maskCount = 0
  try {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'image' && part.fieldname !== 'image[]' && part.fieldname !== 'mask') {
          part.file.resume()
          return reply.code(400).send({ code: 'INVALID_FILE_FIELD', message: '上传字段无效' })
        }
        if (!part.mimetype.startsWith('image/')) {
          part.file.resume()
          return reply.code(400).send({ code: 'INVALID_IMAGE_TYPE', message: '只允许上传图片文件' })
        }
        if (part.fieldname === 'mask') maskCount += 1
        else imageCount += 1
        if (imageCount > config.maxInputImages || maskCount > 1) {
          part.file.resume()
          return reply.code(400).send({ code: 'TOO_MANY_INPUT_IMAGES', message: `每次最多使用 ${config.maxInputImages} 张参考图和 1 张蒙版` })
        }
        const filename = basename(part.filename || `image-${files.length + 1}`)
        const path = join(tempDirectory, `${files.length}-${filename}`)
        await pipeline(part.file, (await import('node:fs')).createWriteStream(path, { flags: 'wx' }))
        if (part.file.truncated) return reply.code(413).send({ code: 'IMAGE_TOO_LARGE', message: `单张图片不能超过 ${config.maxImageFileSizeMb} MB` })
        files.push({ field: part.fieldname, path, filename, mimetype: part.mimetype })
      } else {
        fields[part.fieldname] = part.value
      }
    }
    if (imageCount === 0) return reply.code(400).send({ code: 'IMAGE_REQUIRED', message: '请至少上传一张参考图' })
    if (!assertModel(fields, session, 'image', reply)) return
    if (!assertOutputCount(fields, reply) || !assertPromptLength(fields, reply)) return
    for (const [name, value] of Object.entries(fields)) form.append(name, String(value))
    for (const file of files) form.append(file.field, await openAsBlob(file.path, { type: file.mimetype }), file.filename)
    return await forwardUpstream('images/edits', session, reply, form)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && String(error.code).startsWith('FST_')) {
      return reply.code(413).send({ code: 'UPLOAD_LIMIT_EXCEEDED', message: '上传图片超过服务端限制' })
    }
    throw error
  } finally {
    await rm(tempDirectory, { recursive: true, force: true })
  }
})

const cleanupTimer = setInterval(() => {
  sessions.cleanup()
  const now = Date.now()
  for (const [id, challenge] of challenges) {
    if (challenge.expiresAt <= now) challenges.delete(id)
  }
  for (const attempts of [loginAttemptsByAccount, loginAttemptsByIp]) {
    for (const [key, attempt] of attempts) {
      if (attempt.resetAt <= now) attempts.delete(key)
    }
  }
  modelLimiter.cleanup(now)
}, 15 * 60 * 1000)
cleanupTimer.unref()

app.addHook('onClose', async () => clearInterval(cleanupTimer))

await app.listen({ host, port })
