import { useTranslation } from 'react-i18next'
import type { useCrmAction } from '../../../../facades/comms-crm/records'
import { Notice } from '../../../primitives/Notice'
import { Link } from 'react-router-dom'

/**
 * What became of a CRM write: its refusal, a policy approval it needs, a
 * replacement left half done, or a confirmation the CRM asks for. A surface
 * that waits on the answer itself (a form saving as it changes) takes Confirm
 * and Cancel through `onConfirm` and `onDismiss`.
 */
export const CrmMutationFeedback = ({
  action,
  errorLabel,
  dismissLabel,
  approvalLabel,
  onConfirm,
  onDismiss,
  showSaved = true,
}: {
  errorLabel?: string
  dismissLabel?: string
  approvalLabel?: string
  action: ReturnType<typeof useCrmAction>
  onConfirm?: () => void
  onDismiss?: () => void
  showSaved?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const confirm = onConfirm ?? (() => void action.confirm())
  return (
    <>
      {action.error ? (
        <Notice role="alert" tone="danger">
          {errorLabel ?? t(`fields.errors.${action.error}`, { defaultValue: t('fields.failed') })}
          {action.error === 'CRM_UNAUTHORIZED' ? (
            <Link className="ml-2 underline" to="/admin/apps/deep-crm">
              {t('fields.reconnect')}
            </Link>
          ) : null}
        </Notice>
      ) : null}
      {action.result?.state === 'approval_required' ? (
        <Notice role="alert" tone="warning">
          {approvalLabel ?? t('fields.approvalRequired')}
        </Notice>
      ) : null}
      {showSaved && action.result?.state === 'done' ? (
        <Notice role="status" tone="success">
          {t('fields.saved')}
        </Notice>
      ) : null}
      {action.result?.state === 'partial' ? (
        <Notice role="alert" tone="warning">
          <p>{t('profiles.partialReplacement')}</p>
          <button
            className="admin-button admin-button-primary mt-3"
            disabled={action.pending}
            onClick={confirm}
            type="button"
          >
            {t('profiles.resumeReplacement')}
          </button>
        </Notice>
      ) : null}
      {action.result?.state === 'confirmation' ? (
        <Notice role="status" tone="warning">
          <p className="mb-4 text-sm text-[color:var(--tx2)]">{action.result.message}</p>
          <div className="flex justify-end gap-2">
            <button
              className="admin-button admin-button-secondary"
              onClick={onDismiss ?? action.dismiss}
              type="button"
            >
              {dismissLabel ?? t('fields.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={action.pending}
              onClick={confirm}
              type="button"
            >
              {t('fields.confirm')}
            </button>
          </div>
        </Notice>
      ) : null}
    </>
  )
}
