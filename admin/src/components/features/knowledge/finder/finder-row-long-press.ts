import type { HTMLAttributes, RefObject } from 'react'
import type { FinderMenuActiveTarget } from './finder-menu-target'
import type { FinderRowMenuProps } from './finder-menu-types'

/** Attach the shared context-menu gesture to one Finder row and remember its target. */
export const finderRowLongPress = (
  trigger: HTMLAttributes<HTMLElement>,
  target: FinderMenuActiveTarget,
  setActive: (target: FinderMenuActiveTarget) => void,
  returnFocusRef: RefObject<HTMLElement | null>,
  fallbackFocusRef: RefObject<HTMLElement | null>,
): FinderRowMenuProps['contextTrigger'] => ({
  onClickCapture: trigger.onClickCapture,
  onPointerCancel: trigger.onPointerCancel,
  onPointerMove: trigger.onPointerMove,
  onPointerUp: trigger.onPointerUp,
  onPointerDown: (event) => {
    if (event.pointerType !== 'touch') return
    returnFocusRef.current = event.currentTarget
    fallbackFocusRef.current = event.currentTarget.closest<HTMLElement>(
      '[role="listbox"], .finder-drop-body',
    )
    setActive(target)
    trigger.onPointerDown?.(event)
  },
})
