import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTransferOrganizationOwnership } from '../../../facades/users/member-roster'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'

/** The same handover confirmation for provider and local membership. */
export function useOwnershipTransfer(memberId: string, open: boolean, onClose: () => void,
  onTransferred?: () => void) {
  const { t } = useTranslation('settings')
  const mutation = useTransferOrganizationOwnership()
  const { refreshSession } = useAuthSession()
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => { setError(null) }, [memberId, open])
  const transfer = async () => {
    setError(null)
    try {
      await mutation.mutateAsync({ memberId })
    } catch (caught) {
      setError(formErrorMessage(caught, t('ownership.failed')))
      return
    }
    setRefreshing(true)
    // The handover already committed. Session refresh applies the outgoing Admin role;
    // a network failure here must not invite the person to repeat a successful handover.
    try {
      await refreshSession()
    } catch {
      // The next authenticated request rechecks the live role.
    } finally {
      setRefreshing(false)
      onClose()
      onTransferred?.()
    }
  }
  return { t, mutation, refreshing, error, transfer }
}

export const OwnershipTransferDialog = ({ blocking = false, memberId, name, onClose, onTransferred, open }: {
  blocking?: boolean
  memberId: string
  name: string
  onClose: () => void
  onTransferred?: () => void
  open: boolean
}) => {
  const { t, mutation, refreshing, error, transfer } = useOwnershipTransfer(
    memberId, open, onClose, onTransferred,
  )
  return <ConfirmDialog
    blocking={blocking}
    body={<><p>{t('ownership.body', { name })}</p><FormError>{error}</FormError></>}
    cancelLabel={t('common.cancel')}
    confirmLabel={t('ownership.confirm')}
    onCancel={onClose}
    onConfirm={() => void transfer()}
    open={open}
    pending={mutation.isPending || refreshing}
    title={t('ownership.title', { name })}
  />
}
