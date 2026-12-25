import { useLocation } from 'react-router-dom'
import { appConnectObstacle } from '../../../components/features/apps/app-card-presentation'
import { useApp } from '../../../facades/apps/hooks'
import { appText } from '../../../i18n/apps'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useBack } from '../../../navigation/useBack'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AdminContent, useAdminList } from './AdminContent'
import { AppConnect } from './AppConnect'

/**
 * One app a person was asked to connect: by their team, or by their own machines. The web answers with
 * a dialog where they stand (`AppConnectById`), whether or not the team has Admin, and so does this page.
 */
export default function ConnectApp({ publish }: AdminPublisher) {
  const identifier = useLocation().pathname.split('/').at(-1)
  const query = useApp(identifier)
  const { state } = useAdminList()
  const open = useOpenRoute()
  const close = useBack('/settings/accounts')
  const app = !query.isPlaceholderData && (query.data?.id === identifier || query.data?.slug === identifier)
    ? query.data : undefined
  if (!app) return <AdminContent publish={publish} title={appText('detail.app')}
    items={state({ isPending: query.isFetching, isError: true, refetch: query.refetch },
      appText('mandatory.loadError')) ?? []} />
  const obstacle = appConnectObstacle(app)
  if (!obstacle) return <AppConnect app={app} frame={{ title: app.displayName, items: [], publish: asPage(publish) }}
    initialScope="user" onClose={close} personalOnly reconnectConnection={null} />
  const item: AdminItem = 'href' in obstacle
    ? { id: 'open', kind: 'button', primary: true, label: obstacle.label, run: () => void open(obstacle.href) }
    : { id: 'reason', kind: 'notice', label: obstacle.reason }
  return <AdminContent publish={publish} title={app.displayName} items={[item]} />
}

/** The app's own page shows the review in a sheet. Here it is all there is, so it is the page. */
const asPage = (publish: AdminPublisher['publish']) => ({ sheet, ...screen }: AdminScreen): void =>
  publish(sheet ? { title: sheet.title, items: sheet.items } : screen)
