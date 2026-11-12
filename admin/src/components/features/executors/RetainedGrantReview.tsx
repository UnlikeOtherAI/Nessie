import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { RetainedImportFacade } from '../../../facades/executors/retained-import'
import { useNow } from '../../../hooks/useNow'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { RetainedImportReviewDialog } from './RetainedImportReviewDialog'
import { retainedReviewPresentation, type RetainedRecipientDisplay } from './retained-review-presentation'

export const RetainedGrantReview = ({ facade, display, onClose }: {
  facade: RetainedImportFacade; display: RetainedRecipientDisplay; onClose: () => void
}) => {
  const { t } = useTranslation('executors')
  const now = useNow(1_000)
  const [error, setError] = useState<string | null>(null)
  const grant = facade.grant.data
  if (!grant || facade.grant.isError) return <Dialog open dismissDisabled={facade.revokeGrant.isPending}
    onClose={onClose} title={t('retainedImport.imports')}>
    <QueryState query={facade.grant} loadingLabel={t('retainedImport.loading')}
      errorLabel={t(facade.grant.error instanceof ApiClientError && facade.grant.error.status === 403
        ? 'retainedImport.denied' : 'retainedImport.unavailable')}>{() => null}</QueryState>
  </Dialog>
  const status = grant.status !== 'revoked' && grant.expiresAtMs <= now ? 'expired' : grant.status
  const presentation = retainedReviewPresentation(t, display, grant.challenge)
  return <RetainedImportReviewDialog review={{ ...presentation, kind: 'revoke',
    scope: grant.selection.kind === 'whole_source' ? grant.selection
      : { kind: 'threads', count: grant.selection.threadIds.length, titles: [] },
    details: [...presentation.details, { label: t('retainedImport.grantId'), value: grant.grantId },
      ...(grant.selection.kind === 'threads' ? [
        { label: t('retainedImport.originalThreads'), value: JSON.stringify(grant.selection.threadIds) },
        { label: t('retainedImport.originalProjects'), value: JSON.stringify(grant.selection.projectIds) },
      ] : [])],
    expiresAt: new Date(grant.expiresAtMs).toJSON() ?? '', fingerprint: grant.challenge.issuerKeyId }}
    pending={facade.revokeGrant.isPending} canConfirm={status !== 'revoked'} error={error} onClose={onClose}
    onConfirm={() => { setError(null); facade.revokeGrant.mutate(grant.grantId, {
      onError: cause => setError(t(cause instanceof ApiClientError && cause.status === 403
        ? 'retainedImport.denied' : 'retainedImport.requestFailed')),
    }) }}>
    <p role="status">{t(`retainedImport.importStatus.${status}`)}</p>
    {status === 'pending' ? <p data-nessie-private="native-owner-handoff">
      {t('retainedImport.localConfirmation', { computer: display.computer })}</p> : null}
    <button type="button" className="admin-button admin-button-secondary justify-self-start"
      disabled={facade.grant.isFetching} onClick={() => void facade.grant.refetch()}>{t('retainedImport.refresh')}</button>
  </RetainedImportReviewDialog>
}
