import { Suspense, useEffect, useState } from 'react'

import { usePendingMandatoryActions } from '../../facades/apps/mandatory-actions'
import { lazyDoorway } from '../../hooks/lazy-doorway'

// Feature code the shell mounts but does not need for its first frame
// (docs/standards/admin/first-load.md).
const MandatoryActionsDialog = lazyDoorway(() =>
  import('../../components/features/apps/MandatoryActionsDialog').then((module) => module.MandatoryActionsDialog))

/**
 * The required-actions popup loads its code only once the signed-in person has
 * something outstanding. It then stays mounted, so finishing the last
 * connection never closes the connect dialog mid-flow; it hides itself.
 */
export function MandatoryActionsDoorway() {
  const pending = usePendingMandatoryActions()
  const [opened, setOpened] = useState(false)
  const outstanding = (pending.data?.length ?? 0) > 0
  useEffect(() => { if (outstanding) setOpened(true) }, [outstanding])
  return opened || outstanding ? <Suspense fallback={null}><MandatoryActionsDialog /></Suspense> : null
}
