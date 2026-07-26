function parsePositiveInteger(name: string, fallback: number) {
  const raw = process.env[name]?.trim()
  const value = raw ? Number(raw) : fallback
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`)
  }
  return value
}

function parsePrefixes(name: string, fallback: string) {
  const prefixes = (process.env[name] || fallback)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (prefixes.length === 0) throw new Error(`${name} must contain at least one prefix`)
  return prefixes
}

function parseUrl(name: string, fallback: string) {
  const value = (process.env[name] || fallback).trim().replace(/\/+$/, '')
  const url = new URL(value)
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error(`${name} must use HTTPS in production`)
  }
  return value
}

export const config = {
  host: process.env.BFF_HOST || '0.0.0.0',
  port: parsePositiveInteger('BFF_PORT', 3000),
  trustProxyHops: parsePositiveInteger('TRUST_PROXY_HOPS', 1),
  appOrigin: process.env.APP_ORIGIN?.trim().replace(/\/+$/, '') || '',
  yyhubBaseUrl: parseUrl('YYHUB_BASE_URL', 'https://ai.yyhub.cc.cd'),
  yyhubPublicUrl: parseUrl('YYHUB_PUBLIC_URL', process.env.YYHUB_BASE_URL || 'https://ai.yyhub.cc.cd'),
  maxInputImages: parsePositiveInteger('MAX_INPUT_IMAGES', 3),
  maxOutputImagesPerRequest: parsePositiveInteger('MAX_OUTPUT_IMAGES_PER_REQUEST', 3),
  maxImageFileSizeMb: parsePositiveInteger('MAX_IMAGE_FILE_SIZE_MB', 50),
  maxAgentBatchItems: parsePositiveInteger('MAX_AGENT_BATCH_ITEMS', 4),
  maxAgentImageCallsPerTurn: parsePositiveInteger('MAX_AGENT_IMAGE_CALLS_PER_TURN', 6),
  maxAgentBatchConcurrency: parsePositiveInteger('MAX_AGENT_BATCH_CONCURRENCY', 2),
  maxAgentImagePromptLength: parsePositiveInteger('MAX_AGENT_IMAGE_PROMPT_LENGTH', 8000),
  maxConcurrentModelRequests: parsePositiveInteger('MAX_CONCURRENT_MODEL_REQUESTS', 2),
  maxModelRequestsPerMinute: parsePositiveInteger('MAX_MODEL_REQUESTS_PER_MINUTE', 20),
  maxLoginAttemptsPerAccount: parsePositiveInteger('MAX_LOGIN_ATTEMPTS_PER_ACCOUNT', 5),
  maxLoginAttemptsPerIp: parsePositiveInteger('MAX_LOGIN_ATTEMPTS_PER_IP', 20),
  loginAttemptWindowSeconds: parsePositiveInteger('LOGIN_ATTEMPT_WINDOW_SECONDS', 900),
  maxSessionsTotal: parsePositiveInteger('MAX_SESSIONS_TOTAL', 500),
  maxSessionsPerUser: parsePositiveInteger('MAX_SESSIONS_PER_USER', 3),
  max2FAChallengesTotal: parsePositiveInteger('MAX_2FA_CHALLENGES_TOTAL', 100),
  max2FAChallengesPerIp: parsePositiveInteger('MAX_2FA_CHALLENGES_PER_IP', 3),
  max2FAAttemptsPerChallenge: parsePositiveInteger('MAX_2FA_ATTEMPTS_PER_CHALLENGE', 5),
  imageModelPrefixes: parsePrefixes('IMAGE_MODEL_PREFIXES', 'gpt-image-'),
  agentModelPrefixes: parsePrefixes('AGENT_MODEL_PREFIXES', 'gpt-5'),
  defaultImageModel: process.env.DEFAULT_IMAGE_MODEL?.trim() || 'gpt-image-2',
  defaultAgentModel: process.env.DEFAULT_AGENT_MODEL?.trim() || 'gpt-5.6-sol',
}

if (config.maxAgentBatchConcurrency > config.maxConcurrentModelRequests) {
  throw new Error('MAX_AGENT_BATCH_CONCURRENCY cannot exceed MAX_CONCURRENT_MODEL_REQUESTS')
}
if (config.maxSessionsPerUser > config.maxSessionsTotal) {
  throw new Error('MAX_SESSIONS_PER_USER cannot exceed MAX_SESSIONS_TOTAL')
}
if (config.max2FAChallengesPerIp > config.max2FAChallengesTotal) {
  throw new Error('MAX_2FA_CHALLENGES_PER_IP cannot exceed MAX_2FA_CHALLENGES_TOTAL')
}
if (process.env.NODE_ENV === 'production' && !config.appOrigin) {
  throw new Error('APP_ORIGIN is required in production')
}
if (!config.imageModelPrefixes.some((prefix) => config.defaultImageModel.startsWith(prefix))) {
  throw new Error('DEFAULT_IMAGE_MODEL must match IMAGE_MODEL_PREFIXES')
}
if (!config.agentModelPrefixes.some((prefix) => config.defaultAgentModel.startsWith(prefix))) {
  throw new Error('DEFAULT_AGENT_MODEL must match AGENT_MODEL_PREFIXES')
}

export type PublicConfig = ReturnType<typeof getPublicConfig>

export function getPublicConfig() {
  return {
    maxInputImages: config.maxInputImages,
    maxOutputImagesPerRequest: config.maxOutputImagesPerRequest,
    maxImageFileSizeMb: config.maxImageFileSizeMb,
    maxAgentBatchItems: config.maxAgentBatchItems,
    maxAgentImageCallsPerTurn: config.maxAgentImageCallsPerTurn,
    maxAgentBatchConcurrency: config.maxAgentBatchConcurrency,
    maxAgentImagePromptLength: config.maxAgentImagePromptLength,
    defaultImageModel: config.defaultImageModel,
    defaultAgentModel: config.defaultAgentModel,
  }
}
