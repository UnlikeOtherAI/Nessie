import {
  useCallback,
  useState,
  type CSSProperties,
  type FocusEvent,
  type FormEvent,
  type ReactNode,
} from 'react'

type ComposerShellProps = {
  children: ReactNode
  /** A surface's own look on the one frame, as a class `styles.css` owns. */
  className?: string
  expandedByContent: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  /**
   * A text-labelled Send's rendered width (`useSendSlotWidth`), published as
   * `--compose-send-width` for a surface whose clearance follows it.
   */
  sendWidth?: number | null
  /** `note`: what is written here stays inside the team, and the frame says so. */
  tone?: 'note'
}

/**
 * Follows the width of the element holding Send. A worded Send is as wide as
 * its label in the reader's language and the composer's mode, so a fixed
 * clearance cannot keep text out from under it.
 */
export const useSendSlotWidth = () => {
  const [width, setWidth] = useState<number | null>(null)
  const ref = useCallback((slot: HTMLElement | null) => {
    if (!slot || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setWidth(slot.getBoundingClientRect().width))
    observer.observe(slot)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** Shared message composer frame: focus and staged content expand the same shell. */
export const ComposerShell = ({
  children,
  className,
  expandedByContent,
  onSubmit,
  sendWidth,
  tone,
}: ComposerShellProps) => {
  const [focused, setFocused] = useState(false)
  const handleBlur = (event: FocusEvent<HTMLFormElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (!next && !document.hasFocus()) return
    setFocused(false)
  }
  return (
    <form
      className={className ? `admin-compose ${className}` : 'admin-compose'}
      data-expanded={focused || expandedByContent ? 'true' : 'false'}
      data-tone={tone}
      onBlur={handleBlur}
      onFocus={() => setFocused(true)}
      onSubmit={onSubmit}
      style={sendWidth ? { '--compose-send-width': `${sendWidth}px` } as CSSProperties : undefined}
    >
      {children}
    </form>
  )
}
