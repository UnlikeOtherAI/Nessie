import { useState } from 'react'
import { Skeleton, type SkeletonVariant } from '../primitives/Skeleton'
import { usePagePlaceholder } from './PageArrival'

/**
 * What a lazy screen shows while its code loads: the shared `Skeleton` in the
 * screen's page type, marked `data-route-loading` so the navigation suite's
 * settle can tell a loading chunk from a landed screen
 * (e2e/navigation/lib/freeze.mjs). It is a page-level placeholder, so a
 * screen arriving after a slow chunk keeps a placeholder on screen instead of
 * going blank and fading a second one in (`PageArrival`).
 */
export const RouteLoading = ({ variant }: { variant: SkeletonVariant }) => {
  const [since] = useState(() => performance.now())
  usePagePlaceholder(since)
  return (
    <div data-route-loading="">
      <Skeleton variant={variant} />
    </div>
  )
}
