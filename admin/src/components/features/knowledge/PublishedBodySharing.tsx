import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { publishedBodyReviewIsStale, usePublishedBodyDisclosure } from '../../../facades/knowledge/body-disclosure-hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { DocumentBody } from './DocumentBody'

/** Published pages keep a review doorway: publication alone never releases source restrictions. */
export const PublishedBodySharing = ({ page }: { page: KnowledgePageRecord }) => {
  const { t } = useTranslation('knowledgeContent')
  const [open, setOpen] = useState(false)
  const { review, share, revoke } = usePublishedBodyDisclosure(page.id, open)
  const projects = useProjects()
  const pending = share.isPending || revoke.isPending
  const error = share.error ?? revoke.error
  const project = review.data?.projectName ?? projects.data?.find(row => row.id === page.projectId)?.name
  const version = review.data?.versionNumber ?? page.publishedVersion?.versionNumber
  return <>
    <button className="admin-button admin-button-secondary admin-button-compact"
      onClick={() => { share.reset(); revoke.reset(); setOpen(true) }} type="button">
      {project ? t('bodySharing.review', { project }) : t('bodySharing.reviewUnnamed')}
    </button>
    <Dialog dismissDisabled={pending} onClose={() => setOpen(false)} open={open} size="lg"
      title={project && version ? t('bodySharing.title', { project, version }) : t('bodySharing.titleUnnamed')}>
      <QueryState errorLabel={t('bodySharing.loadError')} loadingLabel={t('loading')} query={review}>
        {() => {
          const current = review.data!
          return <>
          <p className="text-sm text-[color:var(--tx2)]">{t('bodySharing.consequence')}</p>
          <div className="kb-reader my-4 border-y border-[color:var(--sep)] py-4" data-testid="published-body-review">
            <DocumentBody canWrite={false} page={{ ...page, publishedReadOnly: true,
              metadata: null,
              latestVersion: { ...page.publishedVersion!, id: current.versionId, body: current.body } }} />
          </div>
          {current.grantId ? <p className="text-sm text-[color:var(--success-text)]" role="status">
            {t('bodySharing.shared', { project: current.projectName })}
          </p> : null}
          {error ? <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">
            {publishedBodyReviewIsStale(error) ? t('bodySharing.stale')
              : formErrorMessage(error, t('bodySharing.failed'))}
          </p> : null}
          <div className="flex flex-wrap justify-end gap-2 pt-4">
            <button className="admin-button admin-button-secondary" disabled={pending}
              onClick={() => setOpen(false)} type="button">{t('close')}</button>
            {current.grantId ? <button className="admin-button admin-button-secondary" disabled={pending}
              onClick={() => revoke.mutate(current.grantId!)} type="button">{t('bodySharing.stop')}</button>
              : <button className="admin-button admin-button-primary" disabled={pending || review.isFetching}
                onClick={() => share.mutate(current)} type="button">{t('bodySharing.share')}</button>}
          </div>
        </> }}
      </QueryState>
    </Dialog>
  </>
}
