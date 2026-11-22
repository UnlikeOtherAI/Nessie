import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SharePhoneChannel } from './SharePhoneChannel'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { usePersonalSmsThreads } from '../../../facades/comms/clients-sms'

export const PersonalSmsThreads = ({ number }: { number: { id: string; address: string; endpointId: string;
  revision: number } }) => {
  const { t } = useTranslation('comms')
  const team = useSessionTeam()
  const threads = usePersonalSmsThreads(number.endpointId)
  const page = threads.data?.pages[0]
  if (threads.isError) return <p className="p-4" role="alert">{t('smsChannel.unavailable')}</p>
  if (!page) return null
  return <section className="flex-1 space-y-3 p-4">
    <h2 className="font-semibold">{page.address}</h2>
    <span className="text-sm text-[color:var(--tx2)]">{t('menu.onlyYou')}</span>
    {team && <SharePhoneChannel source={{ ...number, teamId: team.id, provider: 'sms' }} />}
    <p className="text-sm text-[color:var(--tx2)]">{t('smsChannel.privateHistory')}</p>
    {page.items.length === 0 ? <p>{t('smsChannel.empty')}</p> :
      <ul className="divide-y divide-[color:var(--sep)]">{threads.data?.pages.flatMap(batch => batch.items).map(row =>
        <li key={row.id}><Link className="block py-3 text-[color:var(--lnk)]"
          to={`/channels/${row.channelId}/threads/${row.id}`}>{row.title || page.address}</Link></li>)}</ul>}
    {threads.hasNextPage && <button type="button" className="admin-button admin-button-secondary"
      disabled={threads.isFetchingNextPage} onClick={() => void threads.fetchNextPage()}>{t('smsChannel.more')}</button>}
  </section>
}
