import type { ComponentType, ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'
import { createFamilyHomeRoutes } from '../home/routes'
import { createFamilyChatRoutes } from '../chat/routes'
import { createFamilyListsRoutes } from '../lists/routes'
import { createFamilyCalendarRoutes } from '../calendar/routes'
import { createFamilyNotesRoutes } from '../notes/routes'
import { createFamilyHelpersRoutes } from '../helpers/routes'
import { createFamilySafeRoutes } from '../safe/routes'
import { createFamilyParentsRoutes } from '../parents/routes'
import { createFamilyMeRoutes } from '../me/routes'
import { createFamilyHelpRoutes } from '../help/routes'
import { createFamilySetupRoutes } from '../setup/routes'

/**
 * Every family section's routes, mounted under `FamilyShellLayout` in
 * `router.tsx`. Each section owns its own route module in its folder; this
 * list only composes them, in the order of `navigation/family-sections.ts`.
 */
export const createFamilyRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  ...createFamilyHomeRoutes(lazyElement),
  ...createFamilyChatRoutes(lazyElement),
  ...createFamilyListsRoutes(lazyElement),
  ...createFamilyCalendarRoutes(lazyElement),
  ...createFamilyNotesRoutes(lazyElement),
  ...createFamilyHelpersRoutes(lazyElement),
  ...createFamilySafeRoutes(lazyElement),
  ...createFamilyParentsRoutes(lazyElement),
  ...createFamilyMeRoutes(lazyElement),
  ...createFamilyHelpRoutes(lazyElement),
  ...createFamilySetupRoutes(lazyElement),
]
