import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'

import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import {
  createTeamCalendarCapabilities, type TeamCalendarPageTools, type TeamCalendarSnapshot,
} from './team-calendar-site-agent'

/**
 * Publishes the Calendar's page tools while the page is on screen. The tools
 * read the snapshot the page drew last and call the page's own handlers, so
 * they can neither see nor do anything its controls cannot.
 */
export const useTeamCalendarSiteAgent = (
  root: RefObject<HTMLElement | null>,
  snapshot: TeamCalendarSnapshot | null,
  actions: Pick<TeamCalendarPageTools, 'show' | 'openFreeTime'>,
): void => {
  const latest = useRef({ snapshot, actions })
  useLayoutEffect(() => { latest.current = { snapshot, actions } })
  const definitions = useMemo(() => createTeamCalendarCapabilities({
    snapshot: () => {
      const element = root.current
      return element && siteAgentElementInView(element, element) ? latest.current.snapshot : null
    },
    show: (change) => latest.current.actions.show(change),
    openFreeTime: (slot) => latest.current.actions.openFreeTime(slot),
  }), [root])
  useSiteAgentCapabilities(root, definitions)
}
