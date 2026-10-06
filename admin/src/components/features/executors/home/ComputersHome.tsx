import { useState } from 'react'
import { useViewport } from '../../../../hooks/useViewport'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CommandLineTab } from './CommandLineTab'
import { ComputersHelpRail } from './ComputersHelpRail'
import { ComputersTable } from './ComputersTable'
import { isFirstTime, type ComputersHomeData, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { InstallTab } from './InstallTab'

const GUIDE_HREF = 'https://nessie.works/docs/executors'

export const HOME_TABS = ['install', 'cli', 'computers'] as const
export type HomeTab = (typeof HOME_TABS)[number]

export type ComputersHomeProps = {
  data: ComputersHomeData
  /** Open or closed to start; absent, open on a wide screen and closed where it would be a drawer. */
  initialHelpOpen?: boolean
  /** Where to land; a first-time reader lands on Install, everyone else on Computers. */
  initialTab?: HomeTab
  manifest: DownloadsManifest
  /** The address Nessie Computer asks for when it is first opened. */
  nessieAddress: string
  /** A fixed clock, so the pictures of this page do not change by the minute. */
  now?: number
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  onOpenComputer: (id: string) => void
  onReviewDrafts: () => void
  shell: ComputersShell
  teamName: string
}

/**
 * Admin › Computers as three tabs rather than one long page: Install (the
 * app, as the two desktops), Command line (the terminal), Computers (one
 * table). A person who has set nothing up lands on Install; a person who has
 * lands on Computers. Team machines never count as "set up" — someone else
 * did that. The help rail is open by default and folds to one button.
 */
export const ComputersHome = ({
  data, initialHelpOpen, initialTab, manifest, nessieAddress, now = Date.now(), onAddComputer,
  onConnectThisComputer, onOpenComputer, onReviewDrafts, shell, teamName,
}: ComputersHomeProps) => {
  const firstTime = isFirstTime(data)
  const [tab, setTab] = useState<HomeTab>(initialTab ?? (firstTime ? 'install' : 'computers'))
  // Open beside the content on a wide screen; closed where it would be a drawer over it.
  const wide = useViewport().atLeast.lg
  const [helpOpen, setHelpOpen] = useState(initialHelpOpen ?? wide)
  const actions: PageHeaderAction[] = [
    { icon: 'plus', id: 'add-computer', label: 'Add a computer', onSelect: onAddComputer, primary: true, priority: 100 },
  ]
  const tabs = (
    <TabBar
      ariaLabel="Computers sections"
      items={[
        { label: 'Step 1 · Install', value: 'install' },
        { label: 'Command line', value: 'cli' },
        { count: data.computers.length, label: 'Computers', value: 'computers' },
      ]}
      onChange={setTab}
      value={tab}
    />
  )
  const drafts = data.drafts
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} title="Computers" />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        {/* Below the header's rule, like every page: the sentence that says what this is, then the strip,
            with the help icon at the strip's right end once the rail is closed. */}
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            Your own Macs, PCs and Linux machines that agents may work on, with Nessie Computer installed.
          </p>
          <div className="flex items-center justify-between gap-3">
            {tabs}
            {helpOpen ? null : (
              <button aria-label="Show help" className="admin-button admin-button-secondary !px-2.5" onClick={() => setHelpOpen(true)}
                title="Help" type="button">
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
                        {drafts.agent} edited copies of {drafts.count === 1 ? 'a folder' : `${drafts.count} folders`} on{' '}
                        {drafts.computer}. Your real files are unchanged until you approve.
                      </span>
                      <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
                        onClick={onReviewDrafts} type="button">
                        <Icon name="eye" size="sm" />
                        Review edits
                      </button>
                    </span>
                  </Notice>
                ) : null}
                <ComputersTable
                  computers={data.computers}
                  empty={
                    <p className="grid justify-items-center gap-3 py-12 text-center text-sm text-[color:var(--tx3)]">
                      <span>No computers yet. Install Nessie Computer on a machine, then add it here.</span>
                      <button className="admin-button admin-button-secondary" onClick={() => setTab('install')} type="button">
                        Show me how
                      </button>
                    </p>
                  }
                  now={now}
                  onOpen={onOpenComputer}
                  teamName={teamName}
                />
                {firstTime && data.computers.length > 0 ? (
                  <p className="text-sm text-[color:var(--tx2)]">
                    You can use all of these; other people set them up. To add a computer of your own, start with{' '}
                    <button className="text-[color:var(--lnk)] hover:underline" onClick={() => setTab('install')} type="button">
                      Step 1 · Install
                    </button>
                    .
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
    </div>
  )
}
