import { useLayoutEffect, useState } from 'react'

import type { NavigationLayout } from './layout'
import { useNavigationLayout } from './mobile-shell'

/** Decide from the width actually allocated to a page's optional column and reader. */
export const decideOptionalColumnFit = (input: {
  layout: NavigationLayout
  minimumWidth: number
  /** The shared allocation in CSS pixels; null or zero before a reading. */
  width: number | null
  /** Keep the last answer when an element is temporarily unmeasurable. */
  current: boolean | null
}): boolean | null => {
  if (input.layout === 'single') return false
  if (input.width === null || input.width <= 0) return input.current
  return input.width >= input.minimumWidth
}

/**
 * An optional column belongs to a split navigation surface only while its
 * actual content allocation can also hold a readable destination beside it.
 * The shell's form-factor layout stays unchanged as the allocation resizes.
 */
export const useOptionalColumnFit = (minimumWidth: number): {
  fits: boolean | null
  width: number | null
  ref: (element: HTMLElement | null) => void
} => {
  const layout = useNavigationLayout()
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [fits, setFits] = useState<boolean | null>(null)
  const [width, setWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    if (!element || layout === 'single') return undefined
    const read = () => {
      const measuredWidth = element.getBoundingClientRect().width
      if (measuredWidth <= 0) return
      setWidth(measuredWidth)
      setFits((current) => decideOptionalColumnFit({ current, layout, minimumWidth, width: measuredWidth }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, layout, minimumWidth])

  return { fits: layout === 'single' ? false : fits, width, ref: setElement }
}
