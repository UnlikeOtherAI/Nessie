import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNews } from '../../../facades/announcements/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { Skeleton } from '../../primitives/Skeleton'
import { TabBar } from '../../primitives/TabBar'
import { NewsContent } from './NewsContent'
import { ReleaseHistory } from './ReleaseHistory'

const TABS = ['news', 'release-notes'] as const
type Tab = typeof TABS[number]

const NewsTabs = ({ news, routeTabs }: { news: ReturnType<typeof useNews>; routeTabs: boolean }) => {
  const { t } = useTranslation('announcements')
  const { t: releaseT } = useTranslation('nativeShell')
  const id = useId()
  // Keep the opening choice when reading News clears the unread count.
  const [initial] = useState<Tab>(() => news.data?.unreadCount ? 'news' : 'release-notes')
  const [local, setLocal] = useState(initial)
  const [route, setRoute] = useTabParam('tab', TABS, initial)
  const tab = routeTabs ? route : local

  return <>
    <div className="shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] pb-3 pt-2">
      <TabBar<Tab>
        ariaLabel={t('newsTitle')}
        idPrefix={id}
        items={[
          { label: t('newsTab'), value: 'news' },
          { label: releaseT('adminUpdate.releaseNotes'), value: 'release-notes' },
        ]}
        onChange={routeTabs ? setRoute : setLocal}
        role="tablist"
        touchTarget
        value={tab}
      />
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" key={tab}>
      {TABS.map((value) => <div
        aria-labelledby={`${id}-tab-${value}`}
        hidden={value !== tab}
        id={`${id}-tabpanel-${value}`}
        key={value}
        role="tabpanel"
        tabIndex={0}
      >
        {value !== tab ? null : value === 'news' ? <NewsContent news={news} /> : <ReleaseHistory />}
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
