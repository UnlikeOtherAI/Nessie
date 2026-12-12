import { TASK_LIST_PRESENTATION_PAGE_SIZE as PAGE_SIZE } from '@nessie/schemas'
import { Skeleton, SkeletonBlock } from '../../primitives/Skeleton'
import { ChatCardShell } from '../../shared/ChatCardShell'

/**
 * What holds a card's place in a message while the card's code loads
 * (docs/standards/admin/first-load.md). Each is the shape its card shows while
 * its own data is still on the way, so the feed keeps its position when the
 * code arrives and the card takes over. None of them says anything.
 */

/** The rows of a ticket list that has not been read yet. The card draws the same rows while it reads. */
export const TicketRowsSkeleton = ({ count }: { count: number }) => (
  <div aria-busy="true" className="grid gap-1">
    {Array.from({ length: Math.min(count, PAGE_SIZE) }, (_, index) => (
      <SkeletonBlock className="h-11 w-full rounded-lg" key={index} />
    ))}
  </div>
)

/** A ticket list: its title row, which holds a button once there is more than one ticket, then its rows. */
export const TicketListFallback = ({ count }: { count: number }) => (
  <ChatCardShell className="grid grid-cols-1 gap-2">
    <SkeletonBlock className={count > 1 ? 'mx-1 h-9 w-40' : 'mx-1 h-5 w-40'} />
    <TicketRowsSkeleton count={count} />
  </ChatCardShell>
)

/** The email card while it finds its mailbox. */
export const EmailCardFallback = () => (
  <ChatCardShell className="email-chat-card">
    <Skeleton className="p-3" variant="list" />
  </ChatCardShell>
)

/** The Open mail row: a label beside one compact button. */
export const MailLauncherFallback = () => <SkeletonBlock className="mt-2 h-8 w-44" />

/** The connect-email card: its heading, title and description above one button. */
export const EmailConnectFallback = () => <SkeletonBlock className="mt-2 h-36 w-full max-w-2xl rounded-lg" />

/** The research card while it reads its run. */
export const ResearchCardFallback = () => (
  <ChatCardShell>
    <div className="flex flex-col gap-2">
      <SkeletonBlock className="h-3 w-40" />
      <SkeletonBlock className="h-3 w-full" />
    </div>
  </ChatCardShell>
)

/** A presented dashboard while it reads its widgets. */
export const DashboardFallback = () => (
  <SkeletonBlock className="mt-2 h-48 w-full rounded-lg border border-[color:var(--sep)]" />
)

/** One embedded widget while it resolves its embed. */
export const EmbeddedWidgetFallback = () => (
  <div style={{ maxWidth: 520 }}>
    <SkeletonBlock className="h-32 w-full rounded-lg border border-[color:var(--sep)]" />
  </div>
)

/** Generic compact chat card placeholder while a rare message card chunk loads. */
export const CompactCardFallback = () => (
  <ChatCardShell>
    <div className="flex flex-col gap-2">
      <SkeletonBlock className="h-3.5 w-36" />
      <SkeletonBlock className="h-3 w-full" />
    </div>
  </ChatCardShell>
)
