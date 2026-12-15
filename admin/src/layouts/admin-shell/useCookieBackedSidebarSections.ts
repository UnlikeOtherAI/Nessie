import { useCallback, useState } from 'react'

import { getCookie, setCookie } from '../../lib/storage'

/**
 * Which of a menu's sections the reader folded, one cookie per section, so
 * the menu a person left is the menu they come back to.
 */
export const useCookieBackedSidebarSections = <SectionId extends string>(
  ids: readonly SectionId[],
  cookieName: (id: SectionId) => string,
  // Where a section starts before the reader has ever toggled it: open, unless
  // this says it starts folded. Read once, when the list mounts.
  startsCollapsed: (id: SectionId) => boolean = () => false,
  scopeKey = '',
) => {
  const readSections = useCallback(() => ids.reduce<Record<SectionId, boolean>>((state, id) => {
    const stored = typeof document === 'undefined' ? null : getCookie(cookieName(id))
    state[id] = stored === null ? startsCollapsed(id) : stored === '1'
    return state
  }, {} as Record<SectionId, boolean>), [cookieName, ids, startsCollapsed])
  const [stored, setStored] = useState(() => ({ scopeKey, sections: readSections() }))
  const collapsedSections = stored.scopeKey === scopeKey ? stored.sections : readSections()

  const toggleSection = useCallback((id: SectionId) => {
    setStored((previous) => {
      const sections = previous.scopeKey === scopeKey ? previous.sections : readSections()
      const nextCollapsed = !sections[id]
      setCookie(cookieName(id), nextCollapsed ? '1' : '0')
      return { scopeKey, sections: { ...sections, [id]: nextCollapsed } }
    })
  }, [cookieName, readSections, scopeKey])

  const setSectionCollapsed = useCallback((id: SectionId, collapsed: boolean) => {
    setStored((previous) => {
      const sections = previous.scopeKey === scopeKey ? previous.sections : readSections()
      if (sections[id] === collapsed) return previous
      setCookie(cookieName(id), collapsed ? '1' : '0')
      return { scopeKey, sections: { ...sections, [id]: collapsed } }
    })
  }, [cookieName, readSections, scopeKey])

  return { collapsedSections, setSectionCollapsed, toggleSection }
}
