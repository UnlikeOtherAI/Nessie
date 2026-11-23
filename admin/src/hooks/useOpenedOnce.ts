import { useState } from 'react'

/**
 * True from a surface's first opening onwards.
 *
 * For a surface that shows itself through its own `open` prop and used to be
 * mounted, closed, with its screen. It plays its close motion after `open`
 * turns false, and keeps what a person typed in it between two openings, so
 * rendering it only while open would drop both. Rendered from its first
 * opening onwards it keeps both, and its code still loads on demand
 * (docs/standards/admin/first-load.md).
 *
 *   const opened = useOpenedOnce(open)
 *   {opened ? <Suspense fallback={null}><ImportDialog open={open} … /></Suspense> : null}
 */
export const useOpenedOnce = (open: boolean): boolean => {
  const [opened, setOpened] = useState(open)
  // Settled during render, so the surface is in the tree on the render that opens it.
  if (open && !opened) setOpened(true)
  return opened || open
}
