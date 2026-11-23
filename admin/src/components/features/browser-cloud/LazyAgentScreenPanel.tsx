import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useSidePanelGeometry } from '../../../hooks/useSidePanelGeometry'
import { Skeleton } from '../../primitives/Skeleton'
import { SidePanelShell } from '../../shared/SidePanelShell'
import { THREAD_PANEL_WIDTH_STORAGE_KEY } from '../channels/thread-panel/thread-panel-layout'
import type { AgentScreenPanelProps } from './AgentScreenPanel'
import { SCREEN_PANEL_WIDTH_STORAGE_KEY } from './agent-screen-panel-layout'

const AgentScreenPanel = lazyDoorway(() =>
  import('./AgentScreenPanel').then((module) => module.AgentScreenPanel))

/** Start loading the browser panel, from whatever is about to open it. */
export const preloadAgentScreenPanel = AgentScreenPanel.preload

/**
 * The browser panel's column while its code is on the way: the same frame at
 * the width the reader left it, so the conversation beside it does not move
 * when the panel lands.
 */
export const AgentScreenPanelPlaceholder = ({
  embedded = false,
  onClose,
}: Pick<AgentScreenPanelProps, 'embedded' | 'onClose'>) => {
  const { t } = useTranslation('browserCloud')
  const geometry = useSidePanelGeometry(SCREEN_PANEL_WIDTH_STORAGE_KEY, {
    linkedLeftKey: THREAD_PANEL_WIDTH_STORAGE_KEY,
  })
  return (
    <SidePanelShell
      fill={embedded}
      ariaLabel={t('common.browser')}
      isClosing={false}
      onClose={onClose}
      panelWidth={geometry.panelWidth}
      persistPanelWidth={geometry.persistPanelWidth}
      resizePanel={geometry.resizePanel}
      resizePanelWithKeyboard={geometry.resizePanelWithKeyboard}
      viewportWidth={geometry.viewportWidth}
    >
      <Skeleton className="p-5" variant="detail" />
    </SidePanelShell>
  )
}

/**
 * The agent's browser panel, loaded when it is first shown
 * (docs/standards/admin/first-load.md). It is the heaviest thing beside a
 * conversation and most conversations never open it.
 */
export const LazyAgentScreenPanel = (props: AgentScreenPanelProps) => (
  <Suspense fallback={<AgentScreenPanelPlaceholder embedded={props.embedded} onClose={props.onClose} />}>
    <AgentScreenPanel {...props} />
  </Suspense>
)
