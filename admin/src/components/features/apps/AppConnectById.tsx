import { useApp } from '../../../facades/apps/hooks'
import { appText } from '../../../i18n/apps'
import { Dialog } from '../../shared/Dialog'
import { AppConnectDialog } from './AppConnectDialog'
import { appCardAction, appUnavailableExplanation } from './app-card-presentation'
import { Link } from 'react-router-dom'

type AppConnectByIdProps = {
  identifier: string
  personalOnly?: boolean
  onClose: () => void
  onConnected?: (connectionId: string) => void
}

/** Mount on demand. A new identifier must never inherit another app's form or pending sign-in. */
export const AppConnectById = (props: AppConnectByIdProps) =>
  <ResolveApp key={props.identifier} {...props} />

const ResolveApp = ({ identifier, onClose, onConnected, personalOnly }: AppConnectByIdProps) => {
  const query = useApp(identifier)
  const app = !query.isPlaceholderData && (query.data?.id === identifier || query.data?.slug === identifier)
    ? query.data : undefined
  if (!app) {
    const loading = query.isFetching
    return <Dialog open onClose={onClose} title={appText('detail.app')}>
      {loading ? <p role="status">{appText('detail.loading')}</p> : (
        <div className="grid justify-items-start gap-4">
          <p role="alert">{appText('mandatory.loadError')}</p>
          <button className="admin-button admin-button-primary" type="button"
            onClick={() => void query.refetch()}>{appText('app.connect')}</button>
        </div>
      )}
    </Dialog>
  }

  // Built-ins own their setup pages. A connected remote can still add another personal account.
  const action = appCardAction(app)
  const destination = action.kind === 'open' || (app.distribution === 'builtin' && action.kind === 'link')
    ? action : null
  const blocked = appUnavailableExplanation(app)
  if (destination || blocked || action.kind === 'disabled' || !app.availableForNewConnections || app.distribution === 'builtin') {
    return <Dialog open onClose={onClose} title={app.displayName}>
      {destination ? (
        <Link className="admin-button admin-button-primary" onClick={onClose} to={destination.href}>
          {destination.label}
        </Link>
      ) : <p role="alert">{action.kind === 'disabled' ? action.title
        : blocked?.text ?? appText('catalog.unavailableForNewConnections')}</p>}
    </Dialog>
  }

  return <AppConnectDialog app={app} open personalOnly={personalOnly} onClose={onClose} onConnected={onConnected} />
}
