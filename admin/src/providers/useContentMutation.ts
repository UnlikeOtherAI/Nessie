import { useTeamContentContext } from './useTeamContentContext'
import { useCallback } from 'react'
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
  const nativeMutate = mutation.mutate
  const nativeMutateAsync = mutation.mutateAsync
  const mutate = useCallback((variables: TVariables,
    callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
    if (isCurrentTeamContent(context)) nativeMutate(variables, guardContentMutationCallbacks(context, callbacks))
  }, [context, nativeMutate])
  const mutateAsync = useCallback((variables: TVariables,
    callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
    assertCurrentTeamContent(context)
    return nativeMutateAsync(variables, guardContentMutationCallbacks(context, callbacks))
  }, [context, nativeMutateAsync])
  return {
    ...mutation,
    mutate,
    mutateAsync,
  }
}
