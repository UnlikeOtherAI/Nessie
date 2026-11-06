import { useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'

import { useAdminContentFrame } from '../components/shared/AdminContentFrame'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { useCommsEndpoints } from '../facades/comms/hooks'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { AddChannelDialog } from '../components/features/comms/AddChannelDialog'
import { useWebsiteChannels } from '../components/features/comms/newsletter/signup/WebsiteChannels'
import { isWebsiteChatProvider } from '../components/features/comms/provider-names'
import { ChannelDetail } from './comms/ChannelDetail'
import { ChannelList } from './comms/ChannelList'
import { WebsiteChatPage } from './comms/WebsiteChatPage'
import { useWhatsAppStatus } from '../facades/comms/whatsapp'

/**
 * Admin › Clients › Channels: the list of channels beside the one that is open. Adding
 * a channel is the screen's one primary action, offered to administrators
 * wherever the list is on screen.
 */
export const CommsAccountsPage = () => {
  const { SectionLinks } = useAdminContentFrame()
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useOpenRoute()
  const parameters = new URLSearchParams(location.search)
  const requestedWhatsApp = parameters.get('whatsapp')
  const whatsAppSessionId = requestedWhatsApp && requestedWhatsApp !== 'new' ? requestedWhatsApp : null
  const whatsappStatus = useWhatsAppStatus()
  const layout = useNavigationLayout()
  const isAdmin = useIsOrganizationAdmin()
  const endpoints = useCommsEndpoints()
  const websites = useWebsiteChannels()
  const [adding, setAdding] = useState(false)
  const showList = !id || layout === 'split'
  // With no channel there is nothing to select: the list column alone says
  // what a channel is and offers the one way to get one.
  const none = endpoints.isSuccess && endpoints.data.endpoints.length === 0 && websites.length === 0
  // A website chat is designed beside a live preview, which needs the whole
  // width; its page stands alone with Back to Channels.
  const selected = id ? endpoints.data?.endpoints.find((endpoint) => endpoint.id === id) : undefined
  if (selected && isWebsiteChatProvider(selected.provider)) return <WebsiteChatPage endpoint={selected} key={id} />
  const actions: PageHeaderAction[] = isAdmin && showList ? [{
    icon: 'plus',
    id: 'add-channel',
    label: t('accounts.add.action'),
    onSelect: () => setAdding(true),
    primary: true,
    priority: 100,
  }] : !isAdmin && showList && whatsappStatus.data?.configured && whatsappStatus.data.canManage ? [{
    icon: 'plus', id: 'connect-whatsapp', label: t('whatsapp.title'),
    onSelect: () => { void navigate('/comms/accounts?whatsapp=new') }, primary: true, priority: 100,
  }] : []
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader actions={actions} title={t('accounts.title')} />
      {/* The list and the open channel are one framed object in the page's
          column, like every other list here; the section's other pages are
          link rows under it rather than inside the list. */}
      <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0">
        <div className="admin-content-page-stack grid gap-8">
          <div className="record-list-frame flex min-h-[26rem]">
            {showList ? (
              <ChannelList onAdd={isAdmin ? () => setAdding(true) : undefined} selectedId={id} wide={none} />
            ) : null}
            {id ? <ChannelDetail id={id} key={id} /> : layout === 'split' && !none ? (
              <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('accounts.select')}</div>
            ) : null}
          </div>
          {showList ? <SectionLinks /> : null}
        </div>
      </div>
      <AddChannelDialog
        key={requestedWhatsApp ?? 'channels'}
        availableMailboxes={endpoints.data?.availableMailboxes ?? []}
        onClose={() => {
          setAdding(false)
          if (requestedWhatsApp) {
            const next = new URLSearchParams(location.search)
            next.delete('whatsapp'); next.delete('phone')
            void navigate({ pathname: location.pathname, search: next.toString() }, { replace: true })
          }
        }}
        open={adding || Boolean(requestedWhatsApp)}
        startWithWhatsApp={Boolean(requestedWhatsApp)}
        whatsAppSessionId={whatsAppSessionId}
        whatsAppInitialNumber={parameters.get('phone') ?? undefined}
        onWhatsAppSession={async session => {
          setAdding(false)
          if (session === requestedWhatsApp) return
          await navigate(`/comms/accounts?whatsapp=${encodeURIComponent(session)}`, { replace: Boolean(requestedWhatsApp) })
        }}
        onWhatsAppConnected={endpointId => {
          setAdding(false)
          void navigate(`/comms/accounts/${encodeURIComponent(endpointId)}`, { replace: Boolean(requestedWhatsApp) })
        }}
      />
    </div>
  )
}
