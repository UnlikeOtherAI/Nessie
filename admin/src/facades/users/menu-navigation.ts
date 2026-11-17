import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { UserNavigationSchema } from '../../lib/navigation-read-projections'
import type { useDisplayUsers } from './display'
import { userKeys } from './keys'

const navigationSchema = UserNavigationSchema.array()

export const useUserNavigation = (source: ReturnType<typeof useDisplayUsers>) =>
  useSavedProductRead(userKeys.navigation, navigationSchema, source, userKeys.display)
