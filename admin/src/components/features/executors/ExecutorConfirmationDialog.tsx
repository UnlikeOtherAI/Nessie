import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { QueryState, type QueryStateProps } from '../../shared/QueryState'

export type ExecutorConfirmationDialogProps = {
  children: ReactNode
  confirmDisabled: boolean
  confirmLabel: string
  confirmPrivate?: boolean
  confirmationToken: string | null
  currentPassword: string
  description?: string
  error: string | null
  errorLabel: string
  loadingLabel: string
  missingTokenError: string
  onClose: () => void
  onConfirm: () => void
  onPasswordChange: (password: string) => void
  onReject: () => void
  open: boolean
  pending: boolean
  query: QueryStateProps['query']
  ready: boolean
  rejectLabel: string
  showPassword: boolean
  title: string
}

/**
 * Shared one-time confirmation modal scaffold used by both
 * `ExecutorAccessChangeDialog` and `ExecutorPromotionDialog`.
 */
export const ExecutorConfirmationDialog = ({
  children,
  confirmDisabled,
  confirmLabel,
  confirmPrivate = false,
  confirmationToken,
  currentPassword,
  description,
  error,
  errorLabel,
  loadingLabel,
  missingTokenError,
  onClose,
  onConfirm,
  onPasswordChange,
  onReject,
  open,
  pending,
  query,
  ready,
  rejectLabel,
  showPassword,
  title,
}: ExecutorConfirmationDialogProps) => {
  const { t } = useTranslation('executors')

  return (
    <Dialog
      description={description}
      dismissDisabled={pending}
      onClose={onClose}
      open={open}
      size="lg"
      title={title}
    >
      <QueryState className="py-6" errorLabel={errorLabel} loadingLabel={loadingLabel} query={query}>
        {() => (ready ? (
          <div className="grid gap-3">
            {children}
            <FormError>{confirmationToken ? undefined : missingTokenError}</FormError>
            {showPassword ? (
              <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">
                {t('review.currentPassword')}
                <input
                  className="admin-input"
                  onChange={(event) => onPasswordChange(event.target.value)}
                  type="password"
                  value={currentPassword}
                />
              </label>
            ) : null}
            <FormError>{error}</FormError>
            <FormActions>
              <Button disabled={!confirmationToken || pending} onClick={onReject} variant="secondary">
                {rejectLabel}
              </Button>
              <Button
                data-nessie-private={confirmPrivate ? 'human-approval' : undefined}
                disabled={confirmDisabled}
                onClick={onConfirm}
                variant="primary"
              >
                {confirmLabel}
              </Button>
            </FormActions>
          </div>
        ) : null)}
      </QueryState>
    </Dialog>
  )
}
