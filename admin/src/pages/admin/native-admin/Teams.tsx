import { useTeamsList } from '../../../components/features/settings/useTeamsList'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

export default function Teams({ publish }: AdminPublisher) {
  const { t, teams, pageRows, footer, open, describe } = useTeamsList()
  const list = useAdminList()
  const pending = list.state(teams, t('adminPages.teamsLoadFailed'))
  const items: AdminItem[] = pending ?? pageRows.map(team => ({
    kind: 'row', id: team.id, label: team.name, avatar: true, detail: describe(team), run: () => void open(team.id),
  }))
  if (!items.length) items.push({ id: 'empty', kind: 'empty', label: t('adminPages.noTeams') })
  if (!pending) items.push(...list.footer(footer))
  return <AdminContent publish={publish} items={items} title={t('adminPages.teams')} />
}
