import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { TabBar } from '../../primitives/TabBar'
import { useTabParam } from '../../../navigation/useTabParam'
import { EmptyState } from '../../shared/EmptyState'
import { HelpRailLayout, useHelpRail } from '../../shared/HelpRail'
import { PageBody } from '../../shared/PageBody'
import type { PageHeaderAction } from '../../shared/page-header-action-types'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { DeepTestAccessTab } from './DeepTestAccessTab'
import { DeepTestHelpRail } from './DeepTestHelpRail'
import type { AccessPerson, AgreementDocument, DeepTestAccess, SecurityProject } from './deep-test-model'
import { SecurityProjectsTable } from './SecurityProjectsTable'

export const DEEP_TEST_HOME_TABS = ['projects', 'access'] as const

export type DeepTestHomeProps = {
  access: DeepTestAccess
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  document: Pick<AgreementDocument, 'revisedAt' | 'version'>
  initialHelpOpen?: boolean
  onNewProject: () => void
  onOpenAgreement: () => void
  onOpenProject: (projectId: string) => void
  people: AccessPerson[]
  projects: SecurityProject[]
}

/**
 * Dev › DeepTest once the reader may use it. Two jobs, so two tabs: Projects
 * — what is waiting in each security project — and Access — who may see any
 * of it and under which agreement. "New security project" is the page's one
 * action.
 */
export const DeepTestHome = ({
  access, banner, document, initialHelpOpen, onNewProject, onOpenAgreement, onOpenProject, people, projects,
}: DeepTestHomeProps) => {
  const { t } = useTranslation('deepTest')
  const help = useHelpRail('deep-test', initialHelpOpen)
  const [tab, setTab] = useTabParam('tab', DEEP_TEST_HOME_TABS, 'projects')
  const actions: PageHeaderAction[] = [
    // The short name: under the DeepTest title it can only mean a security project,
    // and on a phone the title needs the room.
    { icon: 'plus', id: 'new-security-project', label: t('newProjectShort'), onSelect: onNewProject, primary: true, priority: 100 },
  ]
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<DeepTestHelpRail onClose={() => help.setOpen(false)} topic="start" />} wide={help.wide}>
      <ScreenHeader actions={actions} leading={<Icon name="shieldAlert" />} title={t('title')} />
      <PageBody>
        <div className="grid gap-4" data-testid="deep-test-home">
          {banner}
          <p className="max-w-2xl text-sm text-[color:var(--tx2)]">{t('home.description')}</p>
          <TabBar ariaLabel={t('title')} items={[
            { label: t('home.tabs.projects'), value: 'projects', count: projects.length },
            { label: t('home.tabs.access'), value: 'access' },
          ]} onChange={setTab} value={tab} />
        </div>
        {tab === 'projects' ? (
          <SecurityProjectsTable
            empty={<EmptyState title={t('projects.empty.title')}>{t('projects.empty.text')}</EmptyState>}
            onOpen={onOpenProject}
            projects={projects}
          />
        ) : (
          <DeepTestAccessTab access={access} document={document} onOpenAgreement={onOpenAgreement} people={people} />
        )}
      </PageBody>
    </HelpRailLayout>
  )
}
