import { formatAccountId, type AppDetailRecord } from '@nessie/schemas'
import { Section } from '../../shared/PageBody'
import { AllowAgents } from '../accounts/AllowAgents'
import { AppAgentAccessList } from './AppAgentAccessList'
import { appIsManagedDeepCrm } from './app-detail-view'

/**
 * An app's Agents with access. Each connected account is the one grant (plan
 * §6.7, §10.2): `AllowAgents` for `app:<connection>`, the same control that
 * account's own page and an agent's Access tab show. An app with no account of
 * its own — a built-in, or a product-managed service such as DeepWater — keeps
 * the app-wide list, which says how its access is decided. So does DeepCRM:
 * its one connection is the team's managed instance, not anybody's account,
 * and which of its tools an agent holds is chosen per agent (Choose tools).
 */
export const AppAgentsWithAccess = ({ app }: { app: AppDetailRecord }) => {
  if (app.connections.length === 0 || appIsManagedDeepCrm(app)) return <AppAgentAccessList app={app} />
  return (
    <div className="grid gap-6" data-testid="app-agents-with-access">
      {app.connections.map((connection) => (
        <Section key={connection.id} title={connection.displayName}>
          <AllowAgents accountId={formatAccountId('app', connection.id)} />
        </Section>
      ))}
    </div>
  )
}
