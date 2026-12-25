import { useSyncExternalStore, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { siteAgentPageRoots } from '../../../lib/site-agent-page'
import { siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../../../lib/team-content-context'
import { columnEntries, isPublicMenuEntry } from './menu-column'
import { menuEntryFor } from './menu-entry'

export function useMenuCatalogue(
  root: RefObject<HTMLElement | null>, nav: RefObject<HTMLElement | null>, _id: string, label: string,
) {
  const location = useLocation()
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  useSiteAgentCapabilities(nav, [{
    name: 'sidebar_menu_inspect',
    description: 'Read the visible headings, destinations, counts and selection in this menu column.',
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => {
      const element = root.current
      const navigation = nav.current
      if (!element || !navigation || !siteAgentElementInView(element, navigation)
        || !scope.key || !isCurrentTeamContent(scope)
        || !siteAgentPageRoots(document).some(layer => layer.contains(navigation))) {
        return { status: 'failed', error: 'current_sidebar_required' }
      }
      const entries = columnEntries(element)
        .filter(row => isPublicMenuEntry(row) && siteAgentElementInView(element, row)).slice(0, 100)
        .flatMap(row => menuEntryFor(row)?.content ?? [])
      return { status: 'observed', label, entries }
    },
  }], location.key + scope.generation)
}
