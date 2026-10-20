import { useLayoutEffect, useRef } from 'react'
import { useSiteAgentDrawer } from '../../providers/site-agent-context'
import { SiteAgentChat } from './SiteAgentChat'

/** A single SDK-owned frame moves between page rails; Help/Chat only hides its current slot. */
export const SiteAgentChatSurface = () => {
  const drawer = useSiteAgentDrawer()
  const slot = useRef<HTMLDivElement>(null)
  const mount = drawer?.mount
  useLayoutEffect(() => {
    const target = slot.current
    if (!mount || !target) return
    target.appendChild(mount)
  }, [mount])
  if (!drawer || !('mount' in drawer)) return <SiteAgentChat />
  return <div className="flex min-h-0 flex-1 flex-col" data-nessie-site-agent-ignore ref={slot} />
}
