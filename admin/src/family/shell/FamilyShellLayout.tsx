import { lazy, Suspense } from 'react'

const FamilyShellFrame = lazy(() =>
  import('./FamilyShellFrame').then((module) => ({ default: module.FamilyShellFrame })))

/**
 * The frame every family screen sits in (docs/navigation/overview.md →
 * Family shell). `AdminShellLayout` keeps its session gate, section gate and
 * navigation providers and hands a family team straight to this route, so a
 * family gets none of the work chrome and a work team none of this.
 */
export const FamilyShellLayout = () => (
  // The family shell, its CSS and its words load only when a family route mounts.
  <Suspense fallback={null}>
    <FamilyShellFrame layoutComponent={FamilyShellLayout} />
  </Suspense>
)
