import type { ReactNode } from 'react'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { ConfirmDialog } from './ConfirmDialog'

type MutationLike<TVariables> = {
  error: unknown
  isError: boolean
  isPending: boolean
  mutate: (
    variables: TVariables,
    options?: { onSuccess?: () => void },
  ) => void
  mutateAsync?: (variables: TVariables) => Promise<unknown>
  reset: () => void
}

export type ConfirmMutationDialogProps<TVariables> = {
  blocking?: boolean
  body?: ReactNode
  cancelLabel?: string
  confirmDisabled?: boolean
  confirmLabel: string
  destructive?: boolean
  errorFallback: string
  followUp?: boolean
  mutation: MutationLike<TVariables>
  onClose: () => void
  onSuccess?: () => void
  open: boolean
  pendingLabel?: string
  stackActionsOnPhone?: boolean
  title: string
  variables: TVariables | null
}

/**
 * Standard confirm-and-mutate dialog composing {@link ConfirmDialog} with
 * mutation error rendering, reset on dismiss, and close-on-success wiring.
 */
export const ConfirmMutationDialog = <TVariables,>({
  blocking = false,
  body,
  cancelLabel,
  confirmDisabled = false,
  confirmLabel,
  destructive = true,
  errorFallback,
  followUp = false,
  mutation,
  onClose,
  onSuccess,
  open,
  pendingLabel,
  stackActionsOnPhone = false,
  title,
  variables,
}: ConfirmMutationDialogProps<TVariables>) => {
  const handleClose = () => {
    mutation.reset()
    onClose()
  }

  return (
    <ConfirmDialog
      blocking={blocking}
      body={(
        <>
          {body}
          {mutation.isError ? (
            <p className="mt-2 text-[color:var(--danger-text)]" role="alert">
              {formErrorMessage(mutation.error, errorFallback)}
            </p>
          ) : null}
        </>
      )}
      cancelLabel={cancelLabel}
      confirmDisabled={confirmDisabled || variables === null}
      confirmLabel={mutation.isPending && pendingLabel ? pendingLabel : confirmLabel}
      destructive={destructive}
      followUp={followUp}
      onCancel={handleClose}
      onConfirm={() => {
        if (variables === null) return
        const finish = () => {
          mutation.reset()
          onClose()
          onSuccess?.()
        }
        // Prefer `mutateAsync`: TanStack Query drops per-call `mutate` callbacks if the
        // component holding the mutation unmounts while query invalidation is awaited.
        if (mutation.mutateAsync) {
          void mutation.mutateAsync(variables).then(finish, () => undefined)
          return
        }
        mutation.mutate(variables, { onSuccess: finish })
      }}
      open={open}
      pending={mutation.isPending}
      stackActionsOnPhone={stackActionsOnPhone}
      title={title}
    />
  )
}
