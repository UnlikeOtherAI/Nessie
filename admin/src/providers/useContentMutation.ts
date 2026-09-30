import { useTeamContentContext } from './useTeamContentContext'
import {
  useMutation as useTanstackMutation,
  type DefaultError,
  type MutateOptions,
  type QueryClient,
  type UseMutationOptions,
} from '@tanstack/react-query'
import { assertCurrentTeamContent, isCurrentTeamContent, type TeamContentContext } from '../lib/team-content-context'

const guardCallback = <TArgs extends unknown[], TResult>(
  context: TeamContentContext,
  callback?: (...args: TArgs) => TResult,
) => callback ? (...args: TArgs) => {
  if (isCurrentTeamContent(context)) return callback(...args)
} : undefined

export const guardContentMutationCallbacks = <
  TSuccess extends unknown[], TError extends unknown[], TSettled extends unknown[],
>(context: TeamContentContext, callbacks?: {
  onSuccess?: (...args: TSuccess) => unknown
  onError?: (...args: TError) => unknown
  onSettled?: (...args: TSettled) => unknown
}) => ({
  onSuccess: guardCallback(context, callbacks?.onSuccess),
  onError: guardCallback(context, callbacks?.onError),
  onSettled: guardCallback(context, callbacks?.onSettled),
})

/** Every callback belongs to the initiating mounted content generation. */
export const useMutation = <TData = unknown, TError = DefaultError, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
  queryClient?: QueryClient,
) => {
  const context = useTeamContentContext()
  const mutation = useTanstackMutation<TData, TError, TVariables, TContext>({
    ...options,
    ...guardContentMutationCallbacks(context, options),
    onMutate: options.onMutate ? (...args) => {
      assertCurrentTeamContent(context)
      return options.onMutate!(...args)
    } : undefined,
    mutationFn: options.mutationFn ? (...args) => {
      assertCurrentTeamContent(context)
      return options.mutationFn!(...args)
    } : undefined,
  }, queryClient)
  return {
    ...mutation,
    mutate: (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
      if (isCurrentTeamContent(context)) mutation.mutate(variables, guardContentMutationCallbacks(context, callbacks))
    },
    mutateAsync: (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
      assertCurrentTeamContent(context)
      return mutation.mutateAsync(variables, guardContentMutationCallbacks(context, callbacks))
    },
  }
}
