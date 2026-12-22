import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useSiteAgentInstallations } from '../../../facades/site-agents/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useAgentTabs } from './useAgentTabs'

export default function SiteAgents({ publish }: AdminPublisher) {
  const { t } = useTranslation('siteAgents')
  const { t: agents } = useTranslation('agents')
  const open = useOpenRoute()
  const admin = useIsOrganizationAdmin()
  const team = useAuthSession().me?.context.teamId
  const query = useSiteAgentInstallations(team, admin && !!team)
  const { state } = useAdminList()
  const items: AdminItem[] = [useAgentTabs()]
  if (!admin || !team) items.push({
    id: 'denied', kind: 'empty', label: t(admin ? 'chooseTeamTitle' : 'adminOnlyTitle'),
    detail: t(admin ? 'chooseTeam' : 'adminOnly'),
  })
  else {
    items.push({ id: 'intro', kind: 'row', label: t('intro') },
      { id: 'new', kind: 'button', label: t('add'), primary: true, run: () => void open('/admin/site-agents/new') })
    const pending = state(query, t('loadError'))
    if (pending) items.push(...pending)
    else if (!query.data?.length) items.push({ id: 'empty', kind: 'empty', label: t('emptyTitle'), detail: t('empty') })
    else for (const row of query.data) items.push({
      kind: 'row', id: row.id, label: row.name, detail: row.frontendOrigin, meta: t('draftStatus'),
      run: () => void open('/admin/site-agents/' + encodeURIComponent(row.id)),
    })
  }
  return <AdminContent title={agents('list.title')} items={items} publish={publish} />
}
