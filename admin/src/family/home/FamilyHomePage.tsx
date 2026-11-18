import { useMemo, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { activeTeam } from '../../lib/teams'
import { familyViewer } from '../../navigation/family-sections'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFamilyChats } from '../chat/useFamilyChats'
import { useFamilyHelpers } from '../helpers/YourHelpers'
import { showsOwnConnections } from '../me/viewer'
import { SetupDoorwayCard, useSetupProgress } from '../setup/doorway'
import { FamilyPage } from '../shell'
import { AskNessie } from './AskNessie'
import { ChildHelpersCard } from './ChildHelpersCard'
import { ChildrenCard } from './ChildrenCard'
import { HelperRepliesCard } from './HelperRepliesCard'
import { firstNameOf, homeLayout, partOfDay, type HomeCard, type PartOfDay } from './home-model'
import { HomeListCard } from './ListCards'
import { RulesNotice } from './RulesNotice'
import { TodayCard } from './TodayCard'
import './family-home.css'

/** "Good morning, Sarah", or "Good morning" for somebody with no name yet. One literal key each. */
const greeting = (part: PartOfDay, name: string | null, t: TFunction<'family-home'>): string => {
  switch (part) {
    case 'morning': return name ? t('greeting.morning', { name }) : t('greetingAlone.morning')
    case 'afternoon': return name ? t('greeting.afternoon', { name }) : t('greetingAlone.afternoon')
    case 'evening': return name ? t('greeting.evening', { name }) : t('greetingAlone.evening')
  }
}

/**
 * Family Home (docs/plans/2026-11-17-family-teams/mockups/a-home.html): the
 * greeting, Ask Nessie, then the day, what helpers said, the two lists and,
 * for parents, the children. Every card places another section's own parts
 * over the reads the work interface already makes, and loads and fails by
 * itself. A child's Home puts their helpers first and has nothing about
 * other people's chats, the Safe or Parents.
 */
export const FamilyHomePage = () => {
  const { t, i18n } = useTranslation('family-home')
  const { me } = useAuthSession()
  // Read once per visit: the day and the greeting do not move under the person's thumb.
  const [now] = useState(() => new Date())
  const viewer = familyViewer(me)
  const layout = homeLayout(viewer)
  const family = useFamilyChats()
  const helpers = useFamilyHelpers()
  const setup = useSetupProgress()

  const name = firstNameOf(me?.user.displayName)
  const part = partOfDay(now)
  const title = greeting(part, name, t)
  const date = new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)
  const familyName = activeTeam(me)?.label
  const subtitle = familyName ? t('subtitle', { date, family: familyName }) : date
  // The rooms where an agent may follow rules written for this person: their chats with helpers.
  const helperChannelIds = useMemo(() => family.chats
    .filter((chat) => chat.kind === 'helper').map((chat) => chat.channel.id), [family.chats])
  const hired = useMemo(() => helpers.helpers.map((helper) => helper.agent), [helpers.helpers])

  const card = (id: HomeCard): ReactNode => {
    switch (id) {
      case 'ask': return <AskNessie key={id} />
      case 'setup': return !setup.isPending && !setup.isError && !setup.finished ? <SetupDoorwayCard key={id} /> : null
      case 'rules': return <RulesNotice channelIds={helperChannelIds} key={id} />
      case 'childHelpers': return (
        <ChildHelpersCard chats={family.chats} failed={helpers.agents.isError || family.isError}
          helpers={helpers.helpers}
          key={id} loading={helpers.agents.isPending || family.isPending}
          onRetry={() => { void helpers.agents.refetch(); void family.refetch() }} />
      )
      case 'today': return <TodayCard connectsOwn={showsOwnConnections(me)} key={id} now={now} />
      case 'helperReplies': return helpers.agents.isSuccess && family.chats.length > 0
        ? <HelperRepliesCard chats={family.chats} helpers={hired} key={id} now={now} parent={viewer.parent} />
        : null
      case 'shopping': return <HomeListCard key={id} kind="shopping" now={now} />
      case 'toDo': return <HomeListCard key={id} kind="toDo" now={now} />
      case 'children': return <ChildrenCard key={id} now={now} />
    }
  }

  return (
    <FamilyPage subtitle={subtitle} title={title}>
      <div className="fhome" data-viewer={viewer.supervised ? 'child' : viewer.parent ? 'parent' : 'grown-up'}>
        <div className="fhome-top">{layout.top.map(card)}</div>
        <div className="fhome-grid">
          <div className="fhome-column">{layout.left.map(card)}</div>
          <div className="fhome-column">{layout.right.map(card)}</div>
        </div>
      </div>
    </FamilyPage>
  )
}
