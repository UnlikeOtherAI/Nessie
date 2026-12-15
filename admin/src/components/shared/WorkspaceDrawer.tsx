import type { ReactNode } from 'react'
import { useSidePanelGeometry, SIDE_PANEL_MIN_WIDTH } from '../../hooks/useSidePanelGeometry'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useOptionalColumnFit } from '../../navigation/useOptionalColumnFit'
import { Sheet } from '../overlays/Sheet'
import { SidePanelShell } from './SidePanelShell'

/** Route-owned companion surface: a column when it fits, a sheet otherwise,
 * and the route's whole screen on single-column navigation. */
export const WorkspaceDrawer = ({ children, drawer, onClose, open, title }: {
  children: ReactNode
  drawer: ReactNode
  onClose: () => void
  open: boolean
  title: string
}) => {
  const layout = useNavigationLayout()
  const geometry = useSidePanelGeometry('nessie.workspaceDrawerWidth', { isPresent: open })
  const minimumContentWidth = 480
  const allocation = useOptionalColumnFit(SIDE_PANEL_MIN_WIDTH + minimumContentWidth)
  const column = allocation.fits === true
  const width = column && allocation.width
    ? Math.min(geometry.panelWidth, allocation.width - minimumContentWidth)
    : geometry.panelWidth
  const panel = (
    <SidePanelShell
      {...geometry}
      ariaLabel={title}
      containerProps={{ 'data-testid': 'workspace-drawer', 'data-mode': column ? 'column' : 'overlay' }}
      inline isClosing={false} onClose={onClose} panelWidth={width}
    >
      {drawer}
    </SidePanelShell>
  )
  return (
    <section className="relative flex h-full min-h-0 min-w-0 flex-1" ref={allocation.ref}>
      {layout === 'single' && open ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="workspace-drawer" data-mode="page">
          {drawer}
        </div>
      ) : (
        <>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
          {open && column ? panel : null}
          <Sheet onClose={onClose} open={open && !column} side="right" size="auto" title={title}>
            {panel}
          </Sheet>
        </>
      )}
    </section>
  )
}
