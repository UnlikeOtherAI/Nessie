import { useState } from 'react'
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
  data, initialHelpOpen = true, initialTab, manifest, nessieAddress, now = Date.now(), onAddComputer,
  onConnectThisComputer, onOpenComputer, onReviewDrafts, shell, teamName,
}: ComputersHomeProps) => {
  const firstTime = isFirstTime(data)
  const [tab, setTab] = useState<HomeTab>(initialTab ?? (firstTime ? 'install' : 'computers'))
  const [helpOpen, setHelpOpen] = useState(initialHelpOpen)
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
      <ScreenHeader actions={actions} eyebrow="Agents" title="Computers" />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        {/* Below the header's rule, like every page: the sentence that says what this is, then the strip. */}
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            Your own Macs, PCs and Linux machines that agents may work on, with Nessie Computer installed.
          </p>
          {tabs}
        </div>
        <div className={`grid gap-10 ${helpOpen ? 'lg:grid-cols-[minmax(0,1fr)_19rem]' : 'lg:grid-cols-[minmax(0,1fr)_auto]'}`}>
          <div className="grid min-w-0 content-start gap-6">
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
          <ComputersHelpRail guideHref={GUIDE_HREF} onToggle={setHelpOpen} open={helpOpen} />
        </div>
      </div>
    </div>
  )
}
