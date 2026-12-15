import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { UserNavigationSchema } from '../../lib/navigation-read-projections'
import type { useUsers } from './hooks'
import { userKeys } from './keys'

const navigationSchema = UserNavigationSchema.array()

export const useUserNavigation = (source: ReturnType<typeof useUsers>) =>
  useSavedProductRead(userKeys.navigation, navigationSchema, source, userKeys.all)
