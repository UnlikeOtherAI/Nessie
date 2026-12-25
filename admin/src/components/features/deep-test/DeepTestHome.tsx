import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Icon } from '../../primitives/icons'
import { TabBar } from '../../primitives/TabBar'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { useTabParam } from '../../../navigation/useTabParam'
import { EmptyState } from '../../shared/EmptyState'
import { HelpRailLayout, useHelpRail } from '../../shared/HelpRail'
import { PageBody } from '../../shared/PageBody'
import type { PageHeaderAction } from '../../shared/page-header-action-types'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { DeepTestAccessTab } from './DeepTestAccessTab'
import { useHeaderMark } from './deep-test-header'
import { DeepTestHelpRail } from './DeepTestHelpRail'
import type { AccessPerson, AgreementDocument, DeepTestAccess, SecurityProject } from '../../../lib/deep-test-model'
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
 * of it and under which agreement. "New project" is the page's one action: in
 * the header, and again in the empty list, where it is the only thing to do.
 */
export const DeepTestHome = ({
  access, banner, document, initialHelpOpen, onNewProject, onOpenAgreement, onOpenProject, people, projects,
}: DeepTestHomeProps) => {
  const { t } = useTranslation('deepTest')
  const help = useHelpRail('deep-test', initialHelpOpen)
  const [tab, setTab] = useTabParam('tab', DEEP_TEST_HOME_TABS, 'projects')
  // A phone's header also holds Back, the team and Help. A primary action never moves into More,
  // so there it is the plus alone, named for a screen reader, and the title keeps its room.
  const phone = useNavigationLayout() === 'single'
  const actions: PageHeaderAction[] = [{
    compact: phone, icon: 'plus', id: 'new-security-project', label: t('newProjectShort'),
    onSelect: onNewProject, primary: true, priority: 100,
  }]
  const mark = useHeaderMark(<Icon name="shieldAlert" />)
  const empty = (
    <EmptyState action={<Button onClick={onNewProject}>{t('newProjectShort')}</Button>}
      title={t('projects.empty.title')}>
      {t('projects.empty.text')}
    </EmptyState>
  )
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<DeepTestHelpRail onClose={() => help.setOpen(false)} topic="start" />} wide={help.wide}>
      <ScreenHeader actions={actions} leading={mark} title={t('title')} />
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
          <SecurityProjectsTable empty={empty} onOpen={onOpenProject} projects={projects} />
        ) : (
          <DeepTestAccessTab access={access} document={document} onOpenAgreement={onOpenAgreement} people={people} />
        )}
      </PageBody>
    </HelpRailLayout>
  )
}
