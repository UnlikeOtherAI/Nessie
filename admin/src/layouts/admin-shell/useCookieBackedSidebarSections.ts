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
) => {
  const [collapsedSections, setCollapsedSections] = useState<Record<SectionId, boolean>>(
    () =>
      ids.reduce<Record<SectionId, boolean>>((state, id) => {
        const stored = typeof document === 'undefined' ? null : getCookie(cookieName(id))
        state[id] = stored === null ? startsCollapsed(id) : stored === '1'
        return state
      }, {} as Record<SectionId, boolean>),
  )

  const toggleSection = useCallback((id: SectionId) => {
    setCollapsedSections((prev) => {
      const nextCollapsed = !prev[id]
      setCookie(cookieName(id), nextCollapsed ? '1' : '0')
      return { ...prev, [id]: nextCollapsed }
    })
  }, [cookieName])

  const setSectionCollapsed = useCallback((id: SectionId, collapsed: boolean) => {
    setCollapsedSections((prev) => {
      if (prev[id] === collapsed) return prev
      setCookie(cookieName(id), collapsed ? '1' : '0')
      return { ...prev, [id]: collapsed }
    })
  }, [cookieName])

  return { collapsedSections, setSectionCollapsed, toggleSection }
}
