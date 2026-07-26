import { describe, expect, it } from 'vitest'

import { RequestLimiter } from './requestLimiter'

describe('RequestLimiter', () => {
  it('限制同一用户和 key 的并发请求', () => {
    const limiter = new RequestLimiter(20, 2)
    const first = limiter.acquire('1:2', 1_000)
    const second = limiter.acquire('1:2', 1_000)
    expect(first.allowed).toBe(true)
    expect(second.allowed).toBe(true)
    expect(limiter.acquire('1:2', 1_000)).toMatchObject({
      allowed: false,
      code: 'MODEL_CONCURRENCY_LIMITED',
    })
    if (first.allowed) first.release()
    expect(limiter.acquire('1:2', 1_000).allowed).toBe(true)
  })

  it('按一分钟窗口限制请求次数', () => {
    const limiter = new RequestLimiter(2, 2)
    const first = limiter.acquire('1:2', 1_000)
    const second = limiter.acquire('1:2', 2_000)
    if (first.allowed) first.release()
    if (second.allowed) second.release()
    expect(limiter.acquire('1:2', 3_000)).toMatchObject({
      allowed: false,
      code: 'MODEL_RATE_LIMITED',
    })
    expect(limiter.acquire('1:2', 61_001).allowed).toBe(true)
  })

  it('不同 key 相互隔离', () => {
    const limiter = new RequestLimiter(1, 1)
    expect(limiter.acquire('1:2').allowed).toBe(true)
    expect(limiter.acquire('1:3').allowed).toBe(true)
  })
})
