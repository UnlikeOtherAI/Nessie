import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'


import { FormError } from '../../../components/shared/FormActions'
import { Section } from '../../../components/shared/PageBody'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useOpenGlobalAgentHome } from '../../../facades/global-agents/hooks'

/** The board's sole automation doorway opens the ordinary global-agent conversation. */
export const BoardProjectManager = (board: { projectId: string; boardId: string }) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const openHome = useOpenGlobalAgentHome(board)
  return (
    <Section title={t('boardSettings.projectManager')} description={t('boardSettings.projectManagerDescription')}>
      {/* Secondary and at its own width: the header's Open board is the
          page's one primary, and a bare grid child would span the page. */}
      <div>
        <button
          className="admin-button admin-button-secondary"
          disabled={openHome.isPending}
          onClick={() => openHome.mutate('project-manager', {
            onSuccess: ({ channel }) => navigate(`/channels/${channel.id}`),
          })}
          type="button"
        >
          {t('boardSettings.askProjectManager')}
        </button>
      </div>
      <FormError>{openHome.isError ? formErrorMessage(openHome.error, t('boardSettings.projectManagerError')) : undefined}</FormError>
    </Section>
  )
}
