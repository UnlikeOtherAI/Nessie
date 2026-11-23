import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { Skeleton } from '../../../primitives/Skeleton'
import { SidePanelShell } from '../../../shared/SidePanelShell'
import type { ThreadReplyPanelProps } from './ThreadReplyPanel'

const ThreadReplyPanel = lazyDoorway(() =>
  import('./ThreadReplyPanel').then((module) => module.ThreadReplyPanel))

/** Start loading the reply panel, from whatever is about to open a thread. */
export const preloadThreadReplyPanel = ThreadReplyPanel.preload

/**
 * The reply-thread panel, loaded when a thread is first opened
 * (docs/standards/admin/first-load.md).
 *
 * The open thread is in the URL, so a deep link or a restored navigation
 * renders this exactly as a press does. While the code is on the way the
 * panel's own frame stands at the width `useReplyThread` already holds —
 * taken from there rather than read again, because a second reader of the
 * thread's width would unregister the real one from the panel beside it — so
 * the conversation does not move when the thread lands.
 */
export const LazyThreadReplyPanel = (props: ThreadReplyPanelProps) => {
  const { t } = useTranslation('channels')
  const { activeChannel, thread } = props
  return (
    <Suspense
      fallback={(
        <SidePanelShell
          fill={Boolean(activeChannel.dashboardId)}
          ariaLabel={t('overhaul.thread')}
          isClosing={thread.isClosing}
          onClose={thread.closeThread}
          panelWidth={thread.panelWidth}
          persistPanelWidth={thread.persistPanelWidth}
          resizePanel={thread.resizePanel}
          resizePanelWithKeyboard={thread.resizePanelWithKeyboard}
          viewportWidth={thread.viewportWidth}
        >
          <Skeleton className="p-5" variant="feed" />
        </SidePanelShell>
      )}
    >
      <ThreadReplyPanel {...props} />
    </Suspense>
  )
}
