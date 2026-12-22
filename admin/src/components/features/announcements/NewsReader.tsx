import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNews } from '../../../facades/announcements/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { Skeleton } from '../../primitives/Skeleton'
import { TabBar } from '../../primitives/TabBar'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { InternalReleaseNotes } from './InternalReleaseNotes'
import { NewsContent } from './NewsContent'
import { ReleaseHistory } from './ReleaseHistory'

const TABS = ['news', 'release-notes'] as const
const OPERATOR_TABS = [...TABS, 'internal'] as const
type Tab = typeof OPERATOR_TABS[number]

const NewsTabs = ({ news, routeTabs }: { news: ReturnType<typeof useNews>; routeTabs: boolean }) => {
  const { t } = useTranslation('announcements')
  const { t: releaseT } = useTranslation('nativeShell')
  const id = useId()
  // Keep the opening choice when reading News clears the unread count.
  const [initial] = useState<Tab>(() => news.data?.unreadCount ? 'news' : 'release-notes')
  const [local, setLocal] = useState(initial)
  const content = useTeamContentContext()
  const internal = Boolean(content.key && news.data?.internalNotes && !news.isError)
  const tabs = internal ? OPERATOR_TABS : TABS
  const [route, setRoute] = useTabParam<Tab>('tab', tabs, initial)
  const selection = routeTabs ? route : local
  const tab = selection === 'internal' && !internal ? initial : selection

  return <>
    <div className="shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] pb-3 pt-2">
      <TabBar<Tab>
        ariaLabel={t('newsTitle')}
        idPrefix={id}
        items={[
          { label: t('newsTab'), value: 'news' },
          { label: releaseT('adminUpdate.releaseNotes'), value: 'release-notes' },
          ...(internal ? [{ label: releaseT('adminUpdate.internalNotes'), value: 'internal' as const }] : []),
        ]}
        onChange={routeTabs ? setRoute : setLocal}
        role="tablist"
        touchTarget
        value={tab}
      />
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" key={tab}>
      {tabs.map((value) => <div
        aria-labelledby={`${id}-tab-${value}`}
        hidden={value !== tab}
        id={`${id}-tabpanel-${value}`}
        key={value}
        role="tabpanel"
        tabIndex={0}
      >
        {value !== tab ? null : value === 'news' ? <NewsContent news={news} /> : value === 'internal'
          ? <InternalReleaseNotes key={content.generation} /> : <ReleaseHistory />}
      </div>)}
    </div>
  </>
}

export const NewsReader = ({ routeTabs = false }: { routeTabs?: boolean }) => {
  const { t } = useTranslation('announcements')
  const news = useNews()
  if (news.isPending) return <Skeleton className="px-[var(--page-gutter)] py-8" label={t('newsLoading')} variant="feed" />
  return <NewsTabs news={news} routeTabs={routeTabs} />
}
