// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import MarkdownRenderer from './MarkdownRenderer'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('MarkdownRenderer security', () => {
  const containers: HTMLDivElement[] = []

  afterEach(() => {
    delete (window as Window & { markdownInjected?: boolean }).markdownInjected
    for (const container of containers) container.remove()
    containers.length = 0
  })

  it('blocks raw HTML and unsafe URL protocols', async () => {
    const container = document.createElement('div')
    containers.push(container)
    document.body.appendChild(container)
    const root = createRoot(container)

    await act(async () => {
      root.render(<MarkdownRenderer content={'<img src=x onerror="window.markdownInjected=true"><script>window.markdownInjected=true</script>\n[bad](javascript:alert(1))\n[data](data:text/html,payload)'} />)
    })
    await vi.waitFor(() => expect(container.textContent).toContain('bad'))

    expect((window as Window & { markdownInjected?: boolean }).markdownInjected).not.toBe(true)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('[onerror]')).toBeNull()
    for (const link of container.querySelectorAll('a')) expect(link.getAttribute('href')).toBe('#blocked')

    await act(async () => root.unmount())
  })
})
