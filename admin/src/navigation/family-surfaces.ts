import type { Surface } from './page-types'
import { familyHomeSurfaces } from '../family/home/surfaces'
import { familyChatSurfaces } from '../family/chat/surfaces'
import { familyListsSurfaces } from '../family/lists/surfaces'
import { familyCalendarSurfaces } from '../family/calendar/surfaces'
import { familyNotesSurfaces } from '../family/notes/surfaces'
import { familyHelpersSurfaces } from '../family/helpers/surfaces'
import { familySafeSurfaces } from '../family/safe/surfaces'
import { familyParentsSurfaces } from '../family/parents/surfaces'
import { familyMeSurfaces } from '../family/me/surfaces'
import { familyHelpSurfaces } from '../family/help/surfaces'
import { familySetupSurfaces } from '../family/setup/surfaces'

/**
 * The family sections' rows in the surface registry. Each section declares its
 * own screens in `family/<section>/surfaces.ts`; this file only gathers them,
 * so a section adds a screen without touching the registry. Every family path
 * starts with `/family`, which no work route uses.
 */
export const FAMILY_SURFACES: Surface[] = [
  ...familyHomeSurfaces,
  ...familyChatSurfaces,
  ...familyListsSurfaces,
  ...familyCalendarSurfaces,
  ...familyNotesSurfaces,
  ...familyHelpersSurfaces,
  ...familySafeSurfaces,
  ...familyParentsSurfaces,
  ...familyMeSurfaces,
  ...familyHelpSurfaces,
  ...familySetupSurfaces,
]
