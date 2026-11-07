import { ExecutorNavigationSchema } from '../../lib/navigation-read-projections'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { executorKeys } from './keys'
import { useExecutors } from './hooks'

const schema = ExecutorNavigationSchema.array()

/** Saved names and last-known presence never hydrate permissions or monitor readings. */
export const useComputerNavigation = () => {
  const source = useExecutors()
  const data = useSavedProductRead(executorKeys.navigation, schema, source, executorKeys.all)
  return { data, isPending: source.isPending && data === undefined }
}
