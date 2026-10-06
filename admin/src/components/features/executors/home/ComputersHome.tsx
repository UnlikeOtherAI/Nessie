import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useScrollMemory } from '../../../../hooks/useScrollMemory'
import { useViewport } from '../../../../hooks/useViewport'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CommandLineTab } from './CommandLineTab'
import { ComputersHelpRail } from './ComputersHelpRail'
import { ComputersTable } from './ComputersTable'
import {
  publishedTerminalChannels, type ComputersHomeData, type ComputersShell, type DownloadsManifest,
} from './computers-home-model'
import { InstallTab } from './InstallTab'

const GUIDE_HREF = 'https://nessie.works/docs/executors'

export const HOME_TABS = ['install', 'cli', 'computers'] as const
export type HomeTab = (typeof HOME_TABS)[number]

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
  onReviewDrafts: () => void
  /** Remembers how far the page was scrolled when a person comes back to it. */
  scrollKey?: string
  /** The cross-computer list of sessions the reader can open. */
  sessionsHref?: string
  shell: ComputersShell
  teamName: string
  title: string
}

/**
 * Admin › Computers as three tabs rather than one long page: Install (the
 * app, as the two desktops), Command line (the terminal, while a terminal
 * install is published), Computers (one table). A person who has set nothing
 * up lands on Install; a person who has lands on Computers. Machines others
 * shared never count as "set up" — someone else did that. The help rail is
 * open by default and folds to one button.
 */
export const ComputersHome = ({
  data, footer, initialHelpOpen, loading = false, manifest, nessieAddress, now = Date.now(), onAddComputer,
  onConnectThisComputer, onOpenComputer, onPrewarmComputer, onReviewDrafts, scrollKey, sessionsHref, shell, teamName,
  title,
}: ComputersHomeProps) => {
  const { t } = useTranslation('computersHome')
  const hasTerminal = publishedTerminalChannels(manifest).length > 0
  const tabs = hasTerminal ? HOME_TABS : HOME_TABS.filter((value) => value !== 'cli')
  const [tab, setTab] = useTabParam('tab', tabs, data.firstTime ? 'install' : 'computers')
  const scroll = useScrollMemory(scrollKey)
  // Open beside the content on a wide screen; closed where it would be a drawer over it.
  const wide = useViewport().atLeast.lg
  const [helpOpen, setHelpOpen] = useState(initialHelpOpen ?? wide)
  const actions: PageHeaderAction[] = [
    ...(sessionsHref ? [{ href: sessionsHref, id: 'sessions', kind: 'link' as const, label: t('sessions'), priority: 60 }] : []),
    { icon: 'plus', id: 'add-computer', label: t('addComputer'), onSelect: onAddComputer, primary: true, priority: 100 },
  ]
  const drafts = data.drafts
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} title={title} />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5" onScroll={scroll.onScroll}
        ref={scroll.ref}>
        {/* Below the header's rule, like every page: the sentence that says what this is, then the strip,
            with the help icon at the strip's right end once the rail is closed. */}
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t('description')}</p>
          <div className="flex items-center justify-between gap-3">
            <TabBar
              ariaLabel={t('tabs.label')}
              items={[
                { label: t('tabs.install'), value: 'install' as const },
                ...(hasTerminal ? [{ label: t('tabs.cli'), value: 'cli' as const }] : []),
                { count: data.total, label: t('tabs.computers'), value: 'computers' as const },
              ]}
              onChange={setTab}
              value={tab}
            />
            {helpOpen ? null : (
              <button aria-label={t('help.show')} className="admin-button admin-button-secondary !px-2.5"
                onClick={() => setHelpOpen(true)} title={t('help.title')} type="button">
                <Icon name="circleHelp" size="md" />
              </button>
            )}
          </div>
        </div>
        <div className="flex items-start">
          <div className="grid min-w-0 flex-1 content-start gap-6">
            {tab === 'install' ? (
              <InstallTab manifest={manifest} nessieAddress={nessieAddress} onAddComputer={onAddComputer}
                onShowCommandLine={() => setTab('cli')} shell={shell}
                {...(onConnectThisComputer ? { onConnectThisComputer } : {})} />
            ) : null}
            {tab === 'cli' ? (
              <CommandLineTab manifest={manifest} nessieAddress={nessieAddress} onAddComputer={onAddComputer}
                shell={shell} />
            ) : null}
            {tab === 'computers' ? (
              <>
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
                <ComputersTable
                  computers={data.computers}
                  empty={
                    <p className="grid justify-items-center gap-3 py-12 text-center text-sm text-[color:var(--tx3)]">
                      <span>{t('empty.body')}</span>
                      <button className="admin-button admin-button-secondary" onClick={() => setTab('install')} type="button">
                        {t('empty.action')}
                      </button>
                    </p>
                  }
                  loading={loading}
                  now={now}
                  onOpen={onOpenComputer}
                  onPrewarm={onPrewarmComputer}
                  teamName={teamName}
                />
                {data.firstTime && data.computers.length > 0 ? (
                  <p className="text-sm text-[color:var(--tx2)]">
                    {t('othersSetUp')}{' '}
                    <button className="text-[color:var(--lnk)] hover:underline" onClick={() => setTab('install')} type="button">
                      {t('tabs.install')}
                    </button>
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
          {/* Wide screens: the rail slides in and pushes the content. */}
          <div
            aria-hidden={!helpOpen}
            className={`hidden shrink-0 overflow-hidden transition-[width,margin] duration-300 ease-out lg:block ${
              helpOpen ? 'ml-10 w-[19rem]' : 'ml-0 w-0'}`}
          >
            <div className="w-[19rem] border-l border-[color:var(--sep)] pl-8">
              <ComputersHelpRail guideHref={GUIDE_HREF} onClose={() => setHelpOpen(false)} />
            </div>
          </div>
        </div>
        {/* Narrow screens: the same rail as a drawer over the content. */}
        <div className={`fixed inset-0 z-[var(--layer-sheet)] lg:hidden ${helpOpen ? '' : 'pointer-events-none'}`}>
          <div
            aria-hidden
            className={`absolute inset-0 bg-[color:var(--scrim)] transition-opacity duration-300 ${helpOpen ? 'opacity-100' : 'opacity-0'}`}
            onClick={() => setHelpOpen(false)}
          />
          <div
            aria-hidden={!helpOpen}
            className={`absolute inset-y-0 right-0 w-[min(19rem,85vw)] overflow-y-auto bg-[color:var(--panel)] p-5 shadow-xl
              transition-transform duration-300 ease-out ${helpOpen ? 'translate-x-0' : 'translate-x-full'}`}
          >
            <ComputersHelpRail guideHref={GUIDE_HREF} onClose={() => setHelpOpen(false)} />
          </div>
        </div>
      </div>
      {tab === 'computers' ? footer : null}
    </div>
  )
}
