import { useRef, useSyncExternalStore, type RefObject } from 'react'
import { useNativeCatalogue, type ReadCatalogue } from './useNativeCatalogue'
import { useLocation } from 'react-router-dom'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { readNativeShellInfo } from '../../../lib/native-shell'
import { siteAgentPageRoots } from '../../../lib/site-agent-page'
import { siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../../../lib/team-content-context'
import { nativeInterfaceOwnsForeground } from '../../../navigation/native-interface-foreground'
import { useNativeStack } from '../../../navigation/native-stack'
import { columnEntries, isPublicMenuEntry, readMenuColumn } from './menu-column'
import { menuEntryFor } from './menu-entry'

export function useMenuCatalogue(
  root: RefObject<HTMLElement | null>, nav: RefObject<HTMLElement | null>, id: string, label: string,
) {
  const location = useLocation()
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  // Acknowledging a native presenter hides this navigation from the web accessibility tree and page tools.
  useSiteAgentCapabilities(nav, [{
    name: 'sidebar_menu_inspect',
    description: 'Read the visible headings, destinations, counts and selection in this menu column.',
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => {
      const element = root.current
      const navigation = nav.current
      if (!element || !navigation || !siteAgentElementInView(element, navigation)
        || nativeInterfaceOwnsForeground() || !scope.key || !isCurrentTeamContent(scope)
        || !siteAgentPageRoots(document).some(layer => layer.contains(navigation))) {
        return { status: 'failed', error: 'current_sidebar_required' }
      }
      const entries = columnEntries(element)
        .filter(row => isPublicMenuEntry(row) && siteAgentElementInView(element, row)).slice(0, 100)
        .flatMap(row => menuEntryFor(row)?.content ?? [])
      return { status: 'observed', label, entries }
    },
  }], location.key + scope.generation)
  const read = useRef<ReadCatalogue>(() => null)
  read.current = (element, navigation) => {
    const column = readMenuColumn(element, navigation, id, label)
    if (!column) return null
    return { model: column.model, move: column.move, activate: command => {
      column.commands.get(command)?.()
    } }
  }
  const nativeStack = useNativeStack()
  // A regular build draws the list of a section it hands over: Clients, and Dev.
  const enabled = readNativeShellInfo()?.menuColumns === 1 || ((id === 'clients' || id === 'dev') && nativeStack)
  useNativeCatalogue(root, nav, 'menu', enabled, location.key, read)
}
