import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useIssueWebhookSecret } from '../../../facades/triggers/hooks'
import { CopyField } from '../../shared/CopyField'
import { Dialog } from '../../shared/Dialog'

/**
 * Creates or replaces an unsigned webhook's secret and shows that value once.
 */
export const WebhookSecretControl = ({ hasSecret, triggerId }: { hasSecret: boolean; triggerId: string }) => {
  const { t } = useTranslation('triggers')
  const issue = useIssueWebhookSecret()
  const [secret, setSecret] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = () => {
    setError(null)
    issue.mutate(triggerId, {
      onSuccess: (issued) => {
        setCreated(true)
        setSecret(issued.secret)
      },
      onError: (failure) => setError(formErrorMessage(failure, t('facts.secretFailed'))),
    })
  }

  return <>
    <button className="admin-button admin-button-secondary justify-self-start" data-testid="webhook-create-secret"
      disabled={issue.isPending} onClick={create} type="button">
      {t(hasSecret || created ? 'facts.regenerateSecret' : 'facts.createSecret')}
    </button>
    {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    <Dialog onClose={() => setSecret(null)} open={secret !== null} title={t('facts.secret')}>
      {secret ? <CopyField label={t('facts.secret')} value={secret} /> : null}
    </Dialog>
  </>
}
