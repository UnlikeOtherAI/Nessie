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
 * never count as "set up" — someone else did that.
 */
export const ComputersHome = ({
  data, manifest, now, onAddComputer, onConnectThisComputer, onReviewDrafts, path, shell, teamName,
}: ComputersHomeProps) => {
  const firstTime = data.yours.length === 0
  const actions: PageHeaderAction[] = [
    { icon: 'plus', id: 'add-computer', label: 'Add a computer', onSelect: onAddComputer, primary: true, priority: 100 },
  ]
  const install = (
    <GetTheApp firstTime={firstTime} manifest={manifest} onAddComputer={onAddComputer} shell={shell}
      {...(onConnectThisComputer ? { onConnectThisComputer } : {})} />
  )
  const groups = <ComputersGroups data={data} {...(now !== undefined ? { now } : {})} path={path} teamName={teamName} />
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
            {data.draftsWaiting > 0 ? (
              <Notice role="status" tone="info">
                <span className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    {data.draftsWaiting === 1
                      ? 'One change from your runs is waiting for you to apply to a computer.'
                      : `${data.draftsWaiting} changes from your runs are waiting for you to apply to a computer.`}
                  </span>
                  <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5" onClick={onReviewDrafts}
                    type="button">
                    <Icon name="eye" size="sm" />
                    Review them
                  </button>
                </span>
              </Notice>
            ) : null}
            {firstTime ? <>{install}{groups}</> : <>{groups}{install}</>}
          </div>
          <ComputersHelpRail guideHref={GUIDE_HREF} />
        </div>
      </div>
    </div>
  )
}
