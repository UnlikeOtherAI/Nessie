import type { ChatSession } from '../session'
import { AndroidDevMachine } from './DevMachineScreen'
import { AndroidDevMachines, AndroidDevSessionLog } from './DevMachinesScreens'
import { AndroidDevT3SessionDetail } from './DevT3SessionDetailScreen'
import type { DevAction, Palette } from './DevPrimitives'
import type { DevRoute } from './devRoutes'
import { AndroidDevTicket, AndroidDevWork } from './DevWorkScreens'

/**
 * A Dev address, drawn by the screen that owns it. Dev is the tickets being
 * developed, the coding sessions working them and the machines they run on;
 * the page keeps the parts the app does not draw yet (live load, a computer's
 * own sessions, failing CI). The same five screens are ios/DevPage.swift.
 */
export function AndroidDevWorkspace({ api, palette, action, route }: {
  api: ChatSession; palette: Palette; action: DevAction; route: DevRoute
}) {
  switch (route.section) {
    case 'work': return <AndroidDevWork api={api} palette={palette} action={action} done={route.done} />
    case 'ticket': return <AndroidDevTicket api={api} palette={palette} action={action} taskId={route.taskId} />
    case 'sessionLog':
      return <AndroidDevSessionLog api={api} palette={palette} action={action} sessionId={route.sessionId} />
    case 'machines': return <AndroidDevMachines api={api} palette={palette} action={action} />
    case 'machine': return <AndroidDevMachine api={api} palette={palette} action={action} machineId={route.machineId} />
    case 't3Session':
      return (
        <AndroidDevT3SessionDetail
          api={api}
          palette={palette}
          action={action}
          executorId={route.executorId}
          threadId={route.threadId}
        />
      )
  }
}
