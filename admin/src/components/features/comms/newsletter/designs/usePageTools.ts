import { useMemo, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import { useSiteAgentCapabilities } from '../../../../../hooks/useSiteAgentCapabilities'
import { isCurrentTeamContent, readTeamContentContext } from '../../../../../lib/team-content-context'
import { painted } from './page-tool-kit'

/** What every owner gives its capabilities besides its own state: whether it is still there, and a painted commit. */
export type PageToolFence = {
  available: () => boolean
  commit: (change: () => void) => Promise<void>
}

/**
 * Registers a surface's page tools once, over the state it renders now: the
 * capabilities read `live` at call time, retire with the team the surface
 * was opened in and with its element, and commit a change as a click does —
 * rendered and painted before they answer.
 */
export const usePageTools = <Live>(
  root: RefObject<HTMLElement | null>,
  live: Live,
  create: (read: () => Live, fence: PageToolFence) => SiteAgentCapabilityDefinition[],
): void => {
  const latest = useRef(live)
  latest.current = live
  const factory = useRef(create).current
  const admitted = useRef(readTeamContentContext()).current
  const definitions = useMemo(() => factory(() => latest.current, {
    available: () => isCurrentTeamContent(admitted) && !!root.current?.isConnected,
    commit: async (change) => {
      flushSync(change)
      await painted()
    },
  }), [admitted, factory, root])
  useSiteAgentCapabilities(root, definitions)
}
