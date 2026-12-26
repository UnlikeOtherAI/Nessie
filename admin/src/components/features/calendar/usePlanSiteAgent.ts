import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'

import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import { createPlanCapabilities, type PlanPageTools, type PlanSnapshot } from './plan-site-agent'

/**
 * Publishes the page tools of Mine and Shifts while the part is on screen.
 * They read what the page drew last and call its own handlers, so they can
 * neither see nor do anything its controls cannot.
 */
export const usePlanSiteAgent = (
  root: RefObject<HTMLElement | null>, snapshot: PlanSnapshot | null, actions: Omit<PlanPageTools, 'snapshot'>,
): void => {
  const latest = useRef({ snapshot, actions })
  useLayoutEffect(() => { latest.current = { snapshot, actions } })
  const definitions = useMemo(() => createPlanCapabilities({
    snapshot: () => {
      const element = root.current
      return element && siteAgentElementInView(element, element) ? latest.current.snapshot : null
    },
    show: (change) => latest.current.actions.show(change),
    open: (entry) => latest.current.actions.open(entry),
    begin: (start) => latest.current.actions.begin(start),
  }), [root])
  useSiteAgentCapabilities(root, definitions)
}
