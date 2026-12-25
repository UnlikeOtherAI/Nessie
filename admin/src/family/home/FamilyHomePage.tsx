import { useMemo, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { activeTeam, teamsFromMe } from '../../lib/teams'
import { familyViewer, presentationOf } from '../../navigation/family-sections'
import { useMobileLayout } from '../../navigation/mobile-shell'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFamilyChats } from '../chat/useFamilyChats'
import { useFamilyHelpers } from '../helpers/YourHelpers'
import { showsOwnConnections } from '../me/viewer'
import { FamilyPage, FamilyPicture } from '../shell'
import { AddToShoppingCard } from './AddToShoppingCard'
import { AskNessie } from './AskNessie'
import { ChildHelpersCard } from './ChildHelpersCard'
import { ChildrenCard } from './ChildrenCard'
import { ForYouCard } from './ForYouCard'
import { HelperRepliesCard } from './HelperRepliesCard'
import { firstNameOf, homeLayout, homeRowLimit, partOfDay, type HomeCard, type PartOfDay } from './home-model'
import { JobsCard } from './JobsCard'
import { HomeListCard } from './ListCards'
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
 * Family Home (docs/plans/2026-12-22-family-redesign/design.md → Home): what
 * needs the person, then what is happening today, in their presentation's
 * order (`homeLayout`). A grown-up: Ask Nessie, For you, the day, the lists,
 * the children for a parent, and what helpers said. A child: their helpers,
 * their jobs, their day. Every card places another section's own parts over
 * the reads the work interface already makes, and loads and fails by itself.
 */
export const FamilyHomePage = () => {
  const { t, i18n } = useTranslation('family-home')
  const { me } = useAuthSession()
  const openRoute = useOpenRoute()
  // Read once per visit: the day and the greeting do not move under the person's thumb.
  const [now] = useState(() => new Date())
  const viewer = familyViewer(me)
  const presentation = presentationOf(viewer)
  const layout = homeLayout(viewer)
  const rows = homeRowLimit(presentation)
  const family = useFamilyChats()
  const helpers = useFamilyHelpers()

  const name = firstNameOf(me?.user.displayName)
  const grownUp = presentation === 'grown-up'
  const title = grownUp ? greeting(partOfDay(now), name, t) : name ? t('greeting.child', { name }) : t('greetingAlone.child')
  const date = new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)
  // A wider screen's sidebar names the family. On a phone, somebody with more than one is told whose Home this is.
  const phone = useMobileLayout()
  const familyName = phone && teamsFromMe(me, 'family').length > 1 ? activeTeam(me)?.label : undefined
  // The rooms where an agent may follow rules written for this person: their chats with helpers.
  const helperChannelIds = useMemo(() => family.chats
    .filter((chat) => chat.kind === 'helper').map((chat) => chat.channel.id), [family.chats])
  const hired = useMemo(() => helpers.helpers.map((helper) => helper.agent), [helpers.helpers])

  const card = (id: HomeCard): ReactNode => {
    switch (id) {
      case 'ask': return <AskNessie key={id} />
      case 'forYou': return (
        <ForYouCard clashes={grownUp} helperChannelIds={helperChannelIds} key={id} limit={rows} now={now} />
      )
      case 'childHelpers': return (
        <ChildHelpersCard chats={family.chats} failed={helpers.agents.isError || family.isError}
          helpers={helpers.helpers}
          key={id} loading={helpers.agents.isPending || family.isPending}
          onRetry={() => { void helpers.agents.refetch(); void family.refetch() }}
          plain={presentation === 'young'} />
      )
      case 'jobs': return <JobsCard key={id} large={presentation === 'young'} limit={rows} now={now} />
      case 'today': return (
        <TodayCard connectsOwn={grownUp && showsOwnConnections(me)} key={id}
          limit={grownUp ? undefined : rows} now={now} opens={presentation === 'young' ? 'day' : 'week'} own={!grownUp} />
      )
      case 'helperReplies': return helpers.agents.isSuccess && family.chats.length > 0
        ? <HelperRepliesCard chats={family.chats} helpers={hired} key={id} now={now} parent={viewer.parent} />
        : null
      case 'shopping': return <HomeListCard key={id} kind="shopping" now={now} />
      case 'toDo': return <HomeListCard key={id} kind="toDo" now={now} />
      case 'addShopping': return <AddToShoppingCard key={id} />
      case 'children': return <ChildrenCard key={id} now={now} />
    }
  }

  return (
    <FamilyPage
      // The person's picture is their way to Me on every screen size; a young child has no other.
      actions={[{
        collapse: 'never', id: 'family-home-me', kind: 'custom', label: t('me'), priority: 1,
        render: () => (
          <button aria-label={t('me')} className="fam-press fhome-me" onClick={() => void openRoute('/family/me')}
            title={t('me')} type="button">
            <FamilyPicture size="large" />
          </button>
        ),
      }]}
      eyebrow={familyName ? `${date} · ${familyName}` : date}
      title={title}
    >
      <div className="fhome" data-viewer={viewer.supervised ? 'child' : viewer.parent ? 'parent' : 'grown-up'}
        data-view={presentation}>
        <div className="fhome-top">{layout.top.map(card)}</div>
        <div className="fhome-grid">
          <div className="fhome-column">{layout.left.map(card)}</div>
          <div className="fhome-column">{layout.right.map(card)}</div>
        </div>
      </div>
    </FamilyPage>
  )
}
