import { useEffect, type RefObject } from 'react'
import { isReactNativeWebView, readNativeShellInfo } from '../../lib/native-shell'
import {
  nativeChromeSuspended,
  subscribeNativeChromeSuspended,
} from '../../navigation/full-bleed-layers'
import type { SidebarSection } from './ResizableSidebar'

type RnWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
}

export const LIST_COLUMN_MESSAGE_TYPE = 'nessie:list-column'

/**
 * Where the pinned secondary navigation column stands, and which section it
 * belongs to. `left`/`right` are viewport coordinates, which inside the native
 * WebView are the shell's own points, so the shell can place native chrome
 * over the column without a second copy of its width.
 *
 * A `section` of null says there is no pinned column at all — a phone stack,
 * or a route that has none — and retires whatever the shell drew over it.
 */
export type ListColumnMessage = {
  left: number
  right: number
  section: SidebarSection | null
}

// Sub-pixel jitter from a percentage width is not a move worth a message.
const samePosition = (left: ListColumnMessage | null, right: ListColumnMessage): boolean =>
  left !== null
  && left.section === right.section
  && Math.round(left.left) === Math.round(right.left)
  && Math.round(left.right) === Math.round(right.right)

export const describeListColumn = (
  section: SidebarSection,
  rect: { left: number, right: number },
): ListColumnMessage => ({
  left: Math.round(rect.left),
  right: Math.round(rect.right),
  section,
})

/**
 * "There is no pinned column." Only `section` carries meaning here; the rect
 * is inert, and the shell discards it. It is nonetheless a *positive* rect
 * because shipped native builds validate every list-column message against
 * `right > left` before reading its section, and a zero rect was refused —
 * leaving those builds drawing the channels column's creation control over
 * sections that have no column. Keeping this rect valid retires that chrome on
 * builds already in people's hands.
 */
export const RETIRED_LIST_COLUMN: ListColumnMessage = { left: 0, right: 1, section: null }

/** Retire unsupported Finance chrome rather than leaving a previous section's controls over it. */
export const nativeListColumnForShell = (
  message: ListColumnMessage, sections: readonly string[] | undefined,
): ListColumnMessage =>
  message.section === 'finance' && !sections?.includes('finance') ? RETIRED_LIST_COLUMN : message

const post = (message: ListColumnMessage): void => {
  const supported = nativeListColumnForShell(message, readNativeShellInfo()?.screenSections)
  ;(window as RnWindow).ReactNativeWebView?.postMessage(
    JSON.stringify({ ...supported, type: LIST_COLUMN_MESSAGE_TYPE }),
  )
}

/**
 * Report the column's geometry to the native shell for as long as it is
 * mounted, and retire it on the way out. The column is resizable and its width
 * is a per-section preference, so the shell cannot derive any of this: only the
 * document knows where the column ended up.
 */
export const useNativeListColumnBridge = (
  columnRef: RefObject<HTMLElement | null>,
  section: SidebarSection,
): void => {
  useEffect(() => {
    const column = columnRef.current
    if (!isReactNativeWebView() || !column) return undefined

    let posted: ListColumnMessage | null = null
    const report = (): void => {
      // A full-bleed layer hides the column without unmounting it. Reporting
      // its geometry anyway left the shell drawing the creation control over
      // the top of a full-screen browser — a `+` for a list nobody could see.
      const next = nativeChromeSuspended()
        ? RETIRED_LIST_COLUMN
        : describeListColumn(section, column.getBoundingClientRect())
      if (samePosition(posted, next)) return
      posted = next
      post(next)
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(column)
    window.addEventListener('resize', report)
    const unsubscribe = subscribeNativeChromeSuspended(report)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      unsubscribe()
      post(RETIRED_LIST_COLUMN)
    }
  }, [columnRef, section])
}
