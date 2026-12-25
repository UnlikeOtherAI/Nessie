import { useApp } from '../../../facades/apps/hooks'
import { appText } from '../../../i18n/apps'
import { Dialog } from '../../shared/Dialog'
import { AppConnectDialog } from './AppConnectDialog'
import { appConnectObstacle } from './app-card-presentation'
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

  const obstacle = appConnectObstacle(app)
  if (obstacle) {
    return <Dialog open onClose={onClose} title={app.displayName}>
      {'href' in obstacle ? (
        <Link className="admin-button admin-button-primary" onClick={onClose} to={obstacle.href}>
          {obstacle.label}
        </Link>
      ) : <p role="alert">{obstacle.reason}</p>}
    </Dialog>
  }

  return <AppConnectDialog app={app} open personalOnly={personalOnly} onClose={onClose} onConnected={onConnected} />
}
