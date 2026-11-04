import { useTranslation } from 'react-i18next'
import { Notice } from '../../../primitives/Notice'
import { useComputerOwnerConfirmation, useConfirmComputerOwner } from '../../../../facades/executors/computers'
import { formErrorMessage } from '../../../../facades/forms/form-errors'

/**
 * Shown only to the person who paired the computer, and only while its owner
 * proof is missing or spent: until they confirm, the computer cannot read its
 * team's name and cannot serve their personal AI plans.
 */
export const ComputerOwnerConfirmation = ({ executorId, owner }: { executorId: string; owner: boolean }) => {
  const { t } = useTranslation('computerPage')
  const needed = useComputerOwnerConfirmation(executorId, owner)
  const confirm = useConfirmComputerOwner()
  if (!needed.data) return null
  return (
    <Notice data-testid="computer-owner-confirmation" padding="lg" tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1">{t('ownerConfirmation.body')}</p>
        <button className="admin-button admin-button-primary" disabled={confirm.isPending}
          onClick={() => confirm.mutate(executorId)} type="button">
          {t('ownerConfirmation.action')}
        </button>
      </div>
      {confirm.error ? (
        <p className="mt-2" role="alert">{formErrorMessage(confirm.error, t('ownerConfirmation.failed'))}</p>
      ) : null}
    </Notice>
  )
}
