import { describe, expect, it } from 'vitest'

import { validateResponsesBody } from './requestValidation'

const limits = {
  maxInputImages: 3,
  maxImageFileSizeBytes: 4,
  maxPromptCharacters: 20,
}
const image = 'data:image/png;base64,YQ=='

describe('validateResponsesBody', () => {
  it('accepts the managed Responses request shapes', () => {
    expect(validateResponsesBody({
      model: 'gpt-5',
      instructions: 'help',
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'draw' }, { type: 'input_image', image_url: image }] }],
      tools: [{ type: 'image_generation', input_image_mask: { image_url: image } }, { type: 'function', name: 'generate_image_batch' }],
      stream: true,
    }, limits)).toBeNull()
    expect(validateResponsesBody({ model: 'gpt-5', input: 'draw' }, limits)).toBeNull()
  })

  it('counts string input and instructions', () => {
    expect(validateResponsesBody({ model: 'gpt-5', input: 'x'.repeat(21) }, limits)?.code).toBe('PROMPT_TOO_LONG')
    expect(validateResponsesBody({ model: 'gpt-5', instructions: 'x'.repeat(15), input: '123456' }, limits)?.code).toBe('PROMPT_TOO_LONG')
  })

  it('rejects image count, file ids, oversized images, and invalid masks', () => {
    const images = Array.from({ length: 4 }, () => ({ type: 'input_image', image_url: image }))
    expect(validateResponsesBody({ model: 'gpt-5', input: images }, limits)?.code).toBe('TOO_MANY_INPUT_IMAGES')
    expect(validateResponsesBody({ model: 'gpt-5', input: [{ type: 'input_image', file_id: 'file-1' }] }, limits)?.code).toBe('INPUT_FILE_NOT_ALLOWED')
    expect(validateResponsesBody({ model: 'gpt-5', input: [{ type: 'input_image', image_url: 'data:image/png;base64,YWFhYWE=' }] }, limits)?.code).toBe('IMAGE_TOO_LARGE')
    expect(validateResponsesBody({ model: 'gpt-5', input: 'draw', tools: [{ type: 'image_generation', input_image_mask: { file_id: 'file-1' } }] }, limits)?.code).toBe('INPUT_FILE_NOT_ALLOWED')
  })

  it('rejects unknown fields and tools', () => {
    expect(validateResponsesBody({ model: 'gpt-5', input: 'draw', metadata: {} }, limits)?.code).toBe('INVALID_RESPONSES_FIELD')
    expect(validateResponsesBody({ model: 'gpt-5', input: 'draw', tools: [{ type: 'function', name: 'fetch_secret' }] }, limits)?.code).toBe('INVALID_TOOLS')
    expect(validateResponsesBody({ model: 'gpt-5', input: [{ type: 'input_text', image_url: image }] }, limits)?.code).toBe('INVALID_INPUT_IMAGE')
  })
})
