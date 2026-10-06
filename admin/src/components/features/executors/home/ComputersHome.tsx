import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ComputersGroups } from './ComputersGroups'
import { ComputersHelpRail } from './ComputersHelpRail'
import type { ComputersHomeData, ComputersShell, DownloadsManifest } from './computers-home-model'
import { GetTheApp } from './GetTheApp'

const GUIDE_HREF = 'https://nessie.works/docs/executors'

export type ComputersHomeProps = {
  data: ComputersHomeData
  manifest: DownloadsManifest
  /** The address Nessie Computer asks for when it is first opened. */
  nessieAddress: string
  /** A fixed clock, so the pictures of this page do not change by the minute. */
  now?: number
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  onReviewDrafts: () => void
  path: (id: string) => string
  shell: ComputersShell
  teamName: string
}

/**
 * Admin › Computers as a home rather than an inventory. A person who has not
 * set a computer up yet reads what one is and gets the app; a person who has
 * sees theirs first and the install block folded to a heading. Team machines
 * never count as "set up" — someone else did that. On a phone the help comes
 * first, because downloads are for the computer, not the phone in hand.
 */
export const ComputersHome = ({
  data, manifest, nessieAddress, now, onAddComputer, onConnectThisComputer, onReviewDrafts, path, shell, teamName,
}: ComputersHomeProps) => {
  const firstTime = data.yours.length === 0
  const actions: PageHeaderAction[] = [
    { icon: 'plus', id: 'add-computer', label: 'Add a computer', onSelect: onAddComputer, primary: true, priority: 100 },
  ]
  const install = (
    <GetTheApp firstTime={firstTime} manifest={manifest} nessieAddress={nessieAddress} onAddComputer={onAddComputer}
      shell={shell} {...(onConnectThisComputer ? { onConnectThisComputer } : {})} />
  )
  const groups = <ComputersGroups data={data} {...(now !== undefined ? { now } : {})} path={path} teamName={teamName} />
  const drafts = data.drafts
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        eyebrow="Agents"
        subtitleContent={
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            Your own Macs, PCs and Linux machines that agents may work on, with Nessie Computer installed.
          </p>
        }
        title="Computers"
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="grid min-w-0 content-start gap-10">
            {drafts && drafts.count > 0 ? (
              <Notice role="status" tone="info">
                <span className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    {drafts.agent} edited copies of {drafts.count === 1 ? 'a folder' : `${drafts.count} folders`} on{' '}
                    {drafts.computer}. Your real files are unchanged until you approve.
                  </span>
                  <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5" onClick={onReviewDrafts}
                    type="button">
                    <Icon name="eye" size="sm" />
                    Review edits
                  </button>
                </span>
              </Notice>
            ) : null}
            {firstTime ? <>{install}{groups}</> : <>{groups}{install}</>}
          </div>
          <ComputersHelpRail className={firstTime ? 'order-first lg:order-none' : ''} guideHref={GUIDE_HREF} />
        </div>
      </div>
    </div>
  )
}
