import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAdminContentFrame } from '../components/shared/AdminContentFrame'
import { LoadMoreButton } from '../components/shared/LoadMoreButton'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { useCommsEndpoints } from '../facades/comms/hooks'
import { useSessionTeam } from '../facades/projects/hooks'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { lazyDoorway } from '../lib/lazy-doorway'
import { useWebsiteChannels } from '../components/features/comms/newsletter/signup/WebsiteChannels'
import { SharePhoneChannel } from '../components/features/comms/SharePhoneChannel'
import { isWebsiteChatProvider } from '../facades/comms/provider-names'
import { useClientsSmsNumbers, usePersonalSmsThreads } from '../facades/comms/clients-sms'
import { ChannelDetail } from './comms/ChannelDetail'
import { ChannelList } from './comms/ChannelList'

const AddChannelDialog = lazyDoorway(
  () => import('../components/features/comms/AddChannelDialog').then((module) => ({ default: module.AddChannelDialog })),
)
const WebsiteChatPage = lazyDoorway(
  () => import('./comms/WebsiteChatPage').then((module) => ({ default: module.WebsiteChatPage })),
)

const PersonalSmsThreads = ({ number }: { number: { id: string; address: string; endpointId: string; revision: number } }) => {
  const { t } = useTranslation('comms')
  const team = useSessionTeam()
  const threads = usePersonalSmsThreads(number.endpointId)
  const page = threads.data?.pages[0]
  if (threads.isError) return <p className="p-4" role="alert">{t('smsChannel.unavailable')}</p>
  if (!page) return null
  return (
    <section className="flex-1 space-y-3 p-4">
      <h2 className="font-semibold">{page.address}</h2>
      <span className="text-sm text-[color:var(--tx2)]">{t('menu.onlyYou')}</span>
      {team && <SharePhoneChannel source={{ ...number, teamId: team.id, provider: 'sms' }} />}
      <p className="text-sm text-[color:var(--tx2)]">{t('smsChannel.privateHistory')}</p>
      {page.items.length === 0 ? <p>{t('smsChannel.empty')}</p> : (
        <ul className="divide-y divide-[color:var(--sep)]">
          {threads.data?.pages.flatMap((batch) => batch.items).map((row) => (
            <li key={row.id}>
              <Link className="block py-3 text-[color:var(--lnk)]" to={`/channels/${row.channelId}/threads/${row.id}`}>
                {row.title || page.address}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <LoadMoreButton query={threads}>{t('smsChannel.more')}</LoadMoreButton>
    </section>
  )
}

/**
 * Admin › Clients › Channels: the list of channels beside the one that is open. Adding
 * a channel is the screen's primary action whenever the team list is visible.
 */
export const CommsAccountsPage = () => {
  const { SectionLinks } = useAdminContentFrame()
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const layout = useNavigationLayout()
  const canAdd = Boolean(useAuthSession().me?.context.teamId)
  const endpoints = useCommsEndpoints()
  const privateNumbers = useClientsSmsNumbers('personal')
  const personalSms = privateNumbers.isError ? undefined : privateNumbers.data?.find(number => number.endpointId === id)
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
  const actions: PageHeaderAction[] = canAdd && showList ? [{
    icon: 'plus',
    id: 'add-channel',
    label: t('accounts.add.action'),
    onSelect: () => setAdding(true),
    primary: true,
    priority: 100,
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
              <ChannelList onAdd={canAdd ? () => setAdding(true) : undefined} selectedId={id} wide={none} />
            ) : null}
            {id && personalSms ? <PersonalSmsThreads number={personalSms} key={id} /> : id ? <ChannelDetail id={id} key={id} /> : layout === 'split' && !none ? (
              <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('accounts.select')}</div>
            ) : null}
          </div>
          {showList ? <SectionLinks /> : null}
        </div>
      </div>
      {adding ? (
        <AddChannelDialog
          availableMailboxes={endpoints.data?.availableMailboxes ?? []}
          onClose={() => setAdding(false)}
          open={adding}
        />
      ) : null}
    </div>
  )
}
