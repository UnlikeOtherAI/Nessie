import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideFigure, GuideSection } from './guide-section'

// /docs/dashboards: a project's dashboards — building one with Dashboard
// Designer, what the widgets show, arranging and adding widgets by hand,
// keeping the numbers current, giving a service its token, and showing a
// dashboard in a conversation. Projects have their own guide (/docs/projects).

const media = '/media/dashboards'
const tags = linkTags({
  connections: '/docs/connections',
  projects: '/docs/projects',
  share: '/docs/dashboards#share-one-in-a-conversation',
})

export const DashboardsGuidePage = () => {
  const copy = useCopy('dashboardsGuide')
  const { figures } = copy
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-dashboards-are-for" tags={tags}>
        <GuideFigure copy={figures.dashboard} picture={{ height: 1000, src: `${media}/dashboard.webp`, width: 1600 }} />
      </GuideSection>
      <GuideSection copy={copy.where} id="where-to-find-them" tags={tags}>
        <GuideFigure copy={figures.phone} phone picture={{ height: 1688, src: `${media}/dashboard-phone.webp`, width: 780 }} />
      </GuideSection>
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.dataSources} id="where-dashboard-data-comes-from" tags={tags} />
      <GuideSection copy={copy.build} id="build-one-with-dashboard-designer" tags={tags} />
      <GuideSection copy={copy.widgets} id="what-a-dashboard-can-show" tags={tags} />
      <GuideSection copy={copy.arrange} id="arrange-it-yourself" tags={tags} />
      <GuideSection copy={copy.versions} id="check-dashboard-history" tags={tags} />
      <GuideSection copy={copy.addWidget} id="add-a-widget-yourself" tags={tags} />
      <GuideSection copy={copy.upToDate} id="keep-it-up-to-date" tags={tags} />
      <GuideSection copy={copy.token} id="connect-a-service-that-needs-a-token" tags={tags} />
      <GuideSection copy={copy.share} id="share-one-in-a-conversation" tags={tags} />
      <GuideSection copy={copy.rename} id="rename-a-dashboard" tags={tags} />
      <GuideSection copy={copy.deleteDashboard} id="delete-a-dashboard" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
