import type { FormEvent, ReactNode } from 'react'
import { Button, type ButtonVariant } from '../primitives/Button'
import { Dialog } from './Dialog'
import { FormError } from './FormActions'

export type FormDialogProps = {
  blocking?: boolean
  cancelLabel: string
  children: ReactNode
  error?: string | null
  largeClose?: boolean
  onClose: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  open: boolean
  pending?: boolean
  pendingLabel?: string
  size?: 'md' | 'lg' | 'xl'
  submitDisabled?: boolean
  submitLabel: string
  submitVariant?: ButtonVariant
  description?: ReactNode
  title: string
}

/**
 * Standard form dialog composing {@link Dialog}, `<form>`, inline error banner,
 * and right-aligned Cancel / Submit action buttons.
 */
export const FormDialog = ({
  blocking = false,
  cancelLabel,
  children,
  error,
  largeClose = true,
  onClose,
  onSubmit,
  open,
  pending = false,
  pendingLabel,
  size = 'md',
  submitDisabled = false,
  submitLabel,
  submitVariant = 'primary',
  description,
  title,
}: FormDialogProps) => (
  <Dialog
    blocking={blocking}
    description={description}
    dismissDisabled={pending}
    largeClose={largeClose}
    onClose={onClose}
    open={open}
    size={size}
    title={title}
  >
    <form className="grid gap-4" onSubmit={onSubmit}>
      {children}
      <FormError>{error ?? undefined}</FormError>
      <div className="flex select-none justify-end gap-2 pt-2">
        <Button disabled={pending} onClick={onClose} variant="secondary">
          {cancelLabel}
        </Button>
        <Button
          disabled={submitDisabled}
          loading={pending}
          type="submit"
          variant={submitVariant}
        >
          {pending && pendingLabel ? pendingLabel : submitLabel}
        </Button>
      </div>
    </form>
  </Dialog>
)
