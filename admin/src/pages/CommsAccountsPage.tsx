import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { useCommsEndpoints } from '../facades/comms/hooks'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { AddChannelDialog } from './comms/AddChannelDialog'
import { ChannelDetail } from './comms/ChannelDetail'
import { ChannelList } from './comms/ChannelList'

/**
 * Clients › Channels: the list of channels beside the one that is open. Adding
 * a channel is the screen's one primary action, offered to administrators
 * wherever the list is on screen.
 */
export const CommsAccountsPage = () => {
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const layout = useNavigationLayout()
  const isAdmin = useIsOrganizationAdmin()
  const endpoints = useCommsEndpoints()
  const [adding, setAdding] = useState(false)
  const showList = !id || layout === 'split'
  const actions: PageHeaderAction[] = isAdmin && showList ? [{
    icon: faPlus,
    id: 'add-channel',
    label: t('accounts.add.action'),
    onSelect: () => setAdding(true),
    primary: true,
    priority: 100,
  }] : []
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader actions={actions} title={t('accounts.title')} />
      <div className="flex min-h-0 flex-1">
        {showList ? <ChannelList selectedId={id} /> : null}
        {id ? <ChannelDetail id={id} key={id} /> : layout === 'split' ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('accounts.select')}</div>
        ) : null}
      </div>
      <AddChannelDialog
        availableMailboxes={endpoints.data?.availableMailboxes ?? []}
        onClose={() => setAdding(false)}
        open={adding}
      />
    </div>
  )
}
