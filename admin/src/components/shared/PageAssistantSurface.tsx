import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PageAssistantContribution, SiteAgentRailStore } from '../../providers/site-agent-rail-store'

export type PageAssistantDefinition = { label: string; content: ReactNode }

/** The page keeps its providers and conversation while the shared rail owns its placement. */
export const usePageAssistantContribution = (id: string, path: string,
  assistant: PageAssistantDefinition | undefined, store: SiteAgentRailStore | undefined) => {
  const [mount] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex min-h-0 flex-1 flex-col'
    return element
  })
  const label = assistant?.label
  const contribution = useMemo(() => label ? { label, mount } : undefined, [label, mount])
  useLayoutEffect(() => contribution ? store?.registerPageAssistant(id, path, contribution) : undefined,
    [contribution, id, path, store])
  return { contribution, portal: assistant ? createPortal(assistant.content, mount) : null }
}

export const PageAssistantSurface = ({ assistant }: { assistant: PageAssistantContribution }) => {
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const target = slot.current
    if (!target) return
    target.appendChild(assistant.mount)
    return () => { if (assistant.mount.parentElement === target) target.removeChild(assistant.mount) }
  }, [assistant.mount])
  return <div className="flex min-h-0 flex-1 flex-col" ref={slot} />
}
