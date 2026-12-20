import { useTranslation } from 'react-i18next'
import type { PlatformSkillPage } from '@nessie/schemas'
import { usePlatformSkillDenial, usePlatformSkillVersions } from '../../../facades/platform-skills/hooks'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { FormError } from '../../shared/FormActions'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { VersionHistory } from '../knowledge/VersionHistory'
import { skillDocument, skillDocumentVersion } from './document-model'

export const SkillHistoryDialog = ({ page, onClose, onRestore, pending, error }: {
  page: PlatformSkillPage
  onClose: () => void
  onRestore: (versionId: string) => void
  pending: boolean
  error?: string
}) => {
  const { t } = useTranslation('platformSkills')
  const history = usePlatformSkillVersions(page.skillId, page.id, true)
  usePlatformSkillDenial(history.query.error)
  return <Dialog description={page.title} onClose={onClose} open size="xl" title={t('history')}>
    <FormError className="px-4">{error}</FormError>
    <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')} query={history.query}>
      {() => <VersionHistory authorLabel={(version) => t(`author.${version.authorType}`)} canRestore
        onDownload={() => undefined} onRestore={onRestore} page={skillDocument(page)} pending={pending}
        versions={history.items.map(skillDocumentVersion)} />}
    </QueryState>
    <div className="px-4"><PaginationFooter maxPageSize={50} {...history} /></div>
  </Dialog>
}
