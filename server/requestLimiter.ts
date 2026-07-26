export class RequestLimiter {
  private readonly windows = new Map<string, number[]>()
  private readonly active = new Map<string, number>()

  constructor(
    private readonly perMinute: number,
    private readonly concurrent: number,
  ) {}

  acquire(key: string, now = Date.now()) {
    const cutoff = now - 60_000
    const recent = (this.windows.get(key) || []).filter((timestamp) => timestamp > cutoff)
    if (recent.length >= this.perMinute) {
      const retryAfter = Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000))
      return { allowed: false as const, code: 'MODEL_RATE_LIMITED', retryAfter }
    }
    if ((this.active.get(key) || 0) >= this.concurrent) {
      return { allowed: false as const, code: 'MODEL_CONCURRENCY_LIMITED', retryAfter: 1 }
    }
    recent.push(now)
    this.windows.set(key, recent)
    this.active.set(key, (this.active.get(key) || 0) + 1)
    let released = false
    return {
      allowed: true as const,
      release: () => {
        if (released) return
        released = true
        const next = (this.active.get(key) || 1) - 1
        if (next > 0) this.active.set(key, next)
        else this.active.delete(key)
      },
    }
  }

  cleanup(now = Date.now()) {
    const cutoff = now - 60_000
    for (const [key, timestamps] of this.windows) {
      const recent = timestamps.filter((timestamp) => timestamp > cutoff)
      if (recent.length > 0) this.windows.set(key, recent)
      else this.windows.delete(key)
    }
  }
}
