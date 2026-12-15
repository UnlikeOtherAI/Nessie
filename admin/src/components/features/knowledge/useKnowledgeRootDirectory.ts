import { useEffect, useRef } from 'react'
import type { KnowledgeSelectedRoot, KnowledgeVirtualKind } from './useKnowledgeNavigation'

type RootDirectoryInput = {
  activeProductView?: string
  pathname: string
  routeCovered: boolean
  selectedRoot: KnowledgeSelectedRoot
  selectVirtual: (kind: KnowledgeVirtualKind | null) => void
}

/** Entering the directory clears the previous browser; an arriving intent may then open a page. */
export const useKnowledgeRootDirectory = ({
  activeProductView, pathname, routeCovered, selectedRoot, selectVirtual,
}: RootDirectoryInput): void => {
  const entered = useRef(false)
  useEffect(() => {
    if (routeCovered || pathname !== '/knowledge-base') {
      entered.current = false
      return
    }
    // The page-only lookup resolves later. Its home selection belongs to this
    // arrival, so changing selectedRoot must not erase the document it opens.
    if (entered.current) return
    entered.current = true
    if (selectedRoot !== null || activeProductView !== undefined) selectVirtual(null)
  }, [activeProductView, pathname, routeCovered, selectedRoot, selectVirtual])
}
