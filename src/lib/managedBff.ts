export const MANAGED_BFF_PREFIX = '/bff/openai/v1'

const managedRequestControllers = new Set<AbortController>()
const managedRequestWaiters = new Set<() => void>()

export function isManagedBffMode() {
  const configured = import.meta.env.VITE_MANAGED_BFF_MODE
  if (configured === 'true') return true
  if (configured === 'false') return false
  return import.meta.env.MODE !== 'test'
}

export function buildManagedBffUrl(path: string) {
  return `${MANAGED_BFF_PREFIX}/${path.replace(/^\/+/, '')}`
}

export function registerManagedBffRequest(controller: AbortController) {
  if (!isManagedBffMode()) return () => {}
  managedRequestControllers.add(controller)
  return () => {
    managedRequestControllers.delete(controller)
    if (managedRequestControllers.size > 0) return
    for (const resolve of managedRequestWaiters) resolve()
    managedRequestWaiters.clear()
  }
}

export async function abortManagedBffRequests() {
  for (const controller of managedRequestControllers) controller.abort()
  if (managedRequestControllers.size === 0) return
  await new Promise<void>((resolve) => managedRequestWaiters.add(resolve))
}

export async function handleManagedBffResponse(response: Response) {
  if (response.status === 401 || response.status === 409) {
    const payload = await response.clone().json().catch(() => null) as { code?: string | number } | null
    const eventName = payload?.code === 'SESSION_REQUIRED' || payload?.code === 'SESSION_EXPIRED'
      ? 'yoyohub:session-invalid'
      : 'yoyohub:key-invalid'
    window.dispatchEvent(new CustomEvent(eventName))
  }
  return response
}
