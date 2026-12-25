/**
 * Where every address sits: its section, its parents and its depth. The table
 * is the web app's own (`admin/src/navigation/surfaces.ts`), which its lint
 * holds total against the route table. It is data and pure lookups with no
 * DOM, so the app reads the same rows instead of keeping a second copy.
 */
export {
  surfaceParent, surfaceRootPath, surfaceScreen, surfaceSeedChain,
} from '../../../../admin/src/navigation/surface-lookup'
export { CHANNELS_ROOT, matchSurface, normalizeNavigationPathname } from '../../../../admin/src/navigation/surfaces'
export { orderedNavigation } from '../../../../admin/src/navigation/section-order'
export { familyAddressOf } from '../../../../admin/src/navigation/family-addresses'
