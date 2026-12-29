import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useScrollMemory } from '../../../../hooks/useScrollMemory'
import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageArrival } from '../../../shared/PageArrival'
import { SettingsGroup, SettingsLinkRow } from '../../../shared/SettingsRows'
import { ComputersHelpRail } from './ComputersHelpRail'
import { ComputersTable } from './ComputersTable'
import type { ComputersHomeData, ComputersShell, DownloadsManifest } from './computers-home-model'
import { ComputerSetupGuide } from './ComputerSetupGuide'

export type ComputersHomeProps = {
  data: ComputersHomeData
  /** The pager under the Computers tab's table; the page owns which page is shown. */
  footer?: ReactNode
  /** Open or closed to start; absent, open on a wide screen and closed where it would be a drawer. */
  initialHelpOpen?: boolean
  loading?: boolean
  manifest: DownloadsManifest
  /** The address Nessie Computer asks for when it is first opened. */
  nessieAddress: string
  /** A fixed clock, so the pictures of this page do not change by the minute. */
  now?: number
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  onOpenComputer: (id: string) => void
  onPrewarmComputer: (id: string) => void
  /** Present when the current list page failed, including a refresh of cached rows. */
  onRetryList?: () => void
  onReviewDrafts: () => void
  /** Remembers how far the page was scrolled when a person comes back to it. */
  scrollKey?: string
  /** The cross-computer list of sessions the reader can open. */
  sessionsHref?: string
  shell: ComputersShell
  teamName: string
  teamId?: string
  title: string
}

/**
 * Admin › Computers: one list, and no tabs. A person with no computer of
 * their own reads the two setup steps where the table would be — install the
 * app, then connect it — and "Add a computer" in the header starts the same
 * thing for everybody else. Machines other people shared never count as "set
 * up", so their list is followed by the steps. The help rail is open by
 * default and folds to one button.
 */
export const ComputersHome = ({
  data, footer, initialHelpOpen, loading = false, manifest, nessieAddress, now = Date.now(), onAddComputer,
  onConnectThisComputer, onOpenComputer, onPrewarmComputer, onRetryList, onReviewDrafts, scrollKey, sessionsHref,
  shell, teamName, teamId, title,
}: ComputersHomeProps) => {
  const { t } = useTranslation('computersHome')
  const { t: te } = useTranslation('executors')
  const { t: common } = useTranslation('common')
  const { t: projects } = useTranslation('projects')
  const scroll = useScrollMemory(scrollKey)
  const help = useHelpRail('computers-home', initialHelpOpen)
  const actions: PageHeaderAction[] = [
    { icon: 'plus', id: 'add-computer', label: t('addComputer'), onSelect: onAddComputer, primary: true, priority: 100 },
  ]
  const drafts = data.drafts
  const hasComputers = data.computers.length > 0
  // The steps stand in for the table until this person has a computer of
  // their own, and follow a list that is only other people's.
  const showGuide = !loading && !onRetryList && (!hasComputers || data.firstTime)
  return (
    <HelpRailLayout
      onOpen={() => help.setOpen(true)} onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<ComputersHelpRail onClose={() => help.setOpen(false)} />}
      wide={help.wide}
    >
      <ScreenHeader
        actions={actions}
        subtitle={t('description')}
        title={title}
      />
      <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-5" onScroll={scroll.onScroll}
        ref={scroll.ref}>
        <PageArrival>
          <div className="admin-content-page-stack grid min-w-0 grid-cols-1 content-start gap-6">
              {drafts && drafts.count > 0 ? (
                <Notice role="status" tone="info">
                  <span className="flex flex-wrap items-center justify-between gap-3">
                    <span>
                      {drafts.computer
                        ? t('drafts.notice', { computer: drafts.computer, count: drafts.count })
                        : t('drafts.noticeAnywhere', { count: drafts.count })}
                    </span>
                    <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
                      onClick={onReviewDrafts} type="button">
                      <Icon name="eye" size="sm" />
                      {t('drafts.review')}
                    </button>
                  </span>
                </Notice>
              ) : null}
              {onRetryList ? (
                <Notice role="alert" tone="danger" className="flex flex-wrap items-center justify-between gap-3">
                  {projects('projectSettings.computers.loadError')}
                  <Button onClick={onRetryList}>{common('retry')}</Button>
                </Notice>
              ) : null}
              {hasComputers || loading ? (
                <ComputersTable
                  computers={data.computers}
                  empty={null}
                  loading={loading}
                  now={now}
                  onOpen={onOpenComputer}
                  onPrewarm={onPrewarmComputer}
                  teamName={teamName}
                  teamId={teamId}
                />
              ) : null}
              {hasComputers && showGuide ? (
                <p className="text-sm text-[color:var(--tx2)]">{t('othersSetUp')}</p>
              ) : null}
              {showGuide ? (
                <ComputerSetupGuide manifest={manifest} nessieAddress={nessieAddress} onAddComputer={onAddComputer}
                  shell={shell} {...(onConnectThisComputer ? { onConnectThisComputer } : {})} />
              ) : null}
              {sessionsHref ? (
                <SettingsGroup title={t('sessions')}>
                  <SettingsLinkRow description={te('sessions.subtitle')} title={te('sessions.list')} to={sessionsHref} />
                </SettingsGroup>
              ) : null}
          </div>
        </PageArrival>
      </div>
      {hasComputers ? footer : null}
    </HelpRailLayout>
  )
}
