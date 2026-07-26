export interface ResponsesValidationLimits {
  maxInputImages: number
  maxImageFileSizeBytes: number
  maxPromptCharacters: number
}

export interface RequestValidationError {
  status: number
  code: string
  message: string
}

const allowedResponsesFields = new Set([
  'model',
  'instructions',
  'input',
  'tools',
  'tool_choice',
  'stream',
  'max_output_tokens',
])
const allowedFunctionTools = new Set(['generate_image', 'generate_image_batch'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function getDataUrlDecodedSize(value: string) {
  const separatorIndex = value.indexOf(',')
  if (separatorIndex < 0 || !/^data:image\/[a-z0-9.+-]+;base64$/i.test(value.slice(0, separatorIndex))) return null
  const payload = value.slice(separatorIndex + 1)
  if (!/^[a-z0-9+/]*={0,2}$/i.test(payload)) return null
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  return Math.floor(payload.length * 3 / 4) - padding
}

function countPromptCharacters(value: unknown, countDirectString = true): number {
  if (typeof value === 'string') return countDirectString ? value.length : 0
  if (Array.isArray(value)) return value.reduce<number>((total, item) => total + countPromptCharacters(item), 0)
  if (!isRecord(value)) return 0
  return Object.entries(value).reduce((total, [key, item]) => {
    if (key === 'image_url') return total
    if (typeof item === 'string') {
      return ['text', 'prompt', 'arguments', 'output', 'refusal'].includes(key) ? total + item.length : total
    }
    return total + countPromptCharacters(item, false)
  }, 0)
}

function collectInputImages(value: unknown, images: Record<string, unknown>[] = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectInputImages(item, images)
    return images
  }
  if (!isRecord(value)) return images
  if (value.type === 'input_image' || 'image_url' in value || 'file_id' in value) images.push(value)
  for (const item of Object.values(value)) collectInputImages(item, images)
  return images
}

function validateImageDataUrl(value: unknown, limits: ResponsesValidationLimits): RequestValidationError | null {
  if (typeof value !== 'string') {
    return { status: 400, code: 'INVALID_INPUT_IMAGE', message: '参考图必须是有效的 base64 图片' }
  }
  const size = getDataUrlDecodedSize(value)
  if (size === null) {
    return { status: 400, code: 'INVALID_INPUT_IMAGE', message: '参考图必须是有效的 base64 图片' }
  }
  if (size > limits.maxImageFileSizeBytes) {
    return { status: 413, code: 'IMAGE_TOO_LARGE', message: `单张图片不能超过 ${Math.floor(limits.maxImageFileSizeBytes / 1024 / 1024)} MB` }
  }
  return null
}

export function validateResponsesBody(body: Record<string, unknown>, limits: ResponsesValidationLimits): RequestValidationError | null {
  const unknownField = Object.keys(body).find((key) => !allowedResponsesFields.has(key))
  if (unknownField) return { status: 400, code: 'INVALID_RESPONSES_FIELD', message: `Responses 请求字段无效：${unknownField}` }
  if (body.instructions !== undefined && typeof body.instructions !== 'string') {
    return { status: 400, code: 'INVALID_INSTRUCTIONS', message: 'Agent 指令格式无效' }
  }
  if (typeof body.input !== 'string' && !Array.isArray(body.input)) {
    return { status: 400, code: 'INVALID_INPUT', message: 'Agent 输入格式无效' }
  }
  if (body.stream !== undefined && typeof body.stream !== 'boolean') {
    return { status: 400, code: 'INVALID_STREAM_OPTION', message: '流式参数格式无效' }
  }
  if (body.max_output_tokens !== undefined) {
    const maxOutputTokens = Number(body.max_output_tokens)
    if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 8192) {
      return { status: 400, code: 'INVALID_MAX_OUTPUT_TOKENS', message: '输出 Token 上限无效' }
    }
  }

  const promptCharacters = countPromptCharacters(body.input) + countPromptCharacters(body.instructions)
  if (promptCharacters > limits.maxPromptCharacters) {
    return { status: 400, code: 'PROMPT_TOO_LONG', message: '提示词内容过长' }
  }

  const images = collectInputImages(body.input)
  if (images.length > limits.maxInputImages) {
    return { status: 400, code: 'TOO_MANY_INPUT_IMAGES', message: `每次最多使用 ${limits.maxInputImages} 张参考图` }
  }
  for (const image of images) {
    if (image.type !== 'input_image') {
      return { status: 400, code: 'INVALID_INPUT_IMAGE', message: '参考图字段位置无效' }
    }
    if ('file_id' in image) {
      return { status: 400, code: 'INPUT_FILE_NOT_ALLOWED', message: '当前不允许使用服务端文件作为参考图' }
    }
    const error = validateImageDataUrl(image.image_url, limits)
    if (error) return error
  }

  if (body.tool_choice !== undefined && !['auto', 'none', 'required'].includes(String(body.tool_choice))) {
    return { status: 400, code: 'INVALID_TOOL_CHOICE', message: 'Agent 工具选择参数无效' }
  }
  if (body.tools === undefined) return null
  if (!Array.isArray(body.tools) || body.tools.length > 3) {
    return { status: 400, code: 'INVALID_TOOLS', message: 'Agent 工具配置无效' }
  }
  let imageToolCount = 0
  let maskCount = 0
  for (const tool of body.tools) {
    if (!isRecord(tool)) return { status: 400, code: 'INVALID_TOOLS', message: 'Agent 工具配置无效' }
    if (tool.type === 'image_generation') {
      imageToolCount += 1
      if (imageToolCount > 1) return { status: 400, code: 'INVALID_TOOLS', message: '只能配置一个生图工具' }
      if (tool.input_image_mask !== undefined) {
        maskCount += 1
        if (maskCount > 1 || !isRecord(tool.input_image_mask)) {
          return { status: 400, code: 'INVALID_IMAGE_MASK', message: '蒙版配置无效' }
        }
        if ('file_id' in tool.input_image_mask) {
          return { status: 400, code: 'INPUT_FILE_NOT_ALLOWED', message: '当前不允许使用服务端文件作为蒙版' }
        }
        const error = validateImageDataUrl(tool.input_image_mask.image_url, limits)
        if (error) return { ...error, code: error.code === 'IMAGE_TOO_LARGE' ? 'IMAGE_TOO_LARGE' : 'INVALID_IMAGE_MASK', message: error.code === 'IMAGE_TOO_LARGE' ? error.message : '蒙版必须是有效的 base64 图片' }
      }
      continue
    }
    if (tool.type !== 'function' || typeof tool.name !== 'string' || !allowedFunctionTools.has(tool.name)) {
      return { status: 400, code: 'INVALID_TOOLS', message: 'Agent 工具不在允许列表中' }
    }
    if (JSON.stringify(tool).length > limits.maxPromptCharacters * 3) {
      return { status: 400, code: 'INVALID_TOOLS', message: 'Agent 工具配置过大' }
    }
  }
  return null
}
