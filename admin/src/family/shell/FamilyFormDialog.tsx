import { useId, type FormEvent, type ReactNode, type RefObject } from 'react'
import { Dialog } from '../../components/shared/Dialog'
import { FamilyButton } from './FamilyButton'

export type FamilyFormDialogProps = {
  autoComplete?: string
  cancelLabel: string
  children: ReactNode
  error?: ReactNode
  formClassName?: string
  formId?: string
  hideSubmit?: boolean
  initialFocusRef?: RefObject<HTMLElement | null>
  onClose: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  open: boolean
  pending?: boolean
  pendingLabel?: string
  size?: 'md' | 'lg' | 'xl' | 'full'
  submitDisabled?: boolean
  submitLabel: string
  submitTestId?: string
  title: string
}

export const FamilyFormDialog = ({
  autoComplete,
  cancelLabel,
  children,
  error,
  formClassName,
  formId,
  hideSubmit = false,
  initialFocusRef,
  onClose,
  onSubmit,
  open,
  pending = false,
  pendingLabel,
  size,
  submitDisabled = false,
  submitLabel,
  submitTestId,
  title,
}: FamilyFormDialogProps) => {
  const generatedId = useId()
  const resolvedFormId = formId ?? generatedId
  return (
    <Dialog
      dismissDisabled={pending}
      footer={(
        <div className="family-dialog-actions">
          <FamilyButton disabled={pending} onClick={onClose} tone="quiet">{cancelLabel}</FamilyButton>
          {hideSubmit ? null : (
            <FamilyButton
              data-testid={submitTestId}
              disabled={pending || submitDisabled}
              form={resolvedFormId}
              type="submit"
            >
              {pending && pendingLabel ? pendingLabel : submitLabel}
            </FamilyButton>
          )}
        </div>
      )}
      initialFocusRef={initialFocusRef}
      onClose={onClose}
      open={open}
      size={size}
      title={title}
    >
      <form
        autoComplete={autoComplete}
        className={['family-form', formClassName].filter(Boolean).join(' ')}
        id={resolvedFormId}
        noValidate
        onSubmit={onSubmit}
      >
        {children}
        {error}
      </form>
    </Dialog>
  )
}
