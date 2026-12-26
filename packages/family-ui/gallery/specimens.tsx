import type { ReactNode } from 'react'

import {
  FamBadge, FamButton, FamChoiceChips, FamDayStrip, FamDisc, FamEmpty, FamEntry, FamField, FamHeader, FamHelperTile,
  FamHours, FamJobCard, FamLink, FamNotice, FamPeople, FamProgress, FamRoundButton, FamRow, FamRowIcon, FamSection,
  FamSidebar, FamTab, FamTabBar, FamTick, FamTickRow, FamWarning, type FamPerson,
} from '../src/index'

/** Every component of the library as the web draws it, for the page the developer approves it from. */

const nothing = () => undefined
const icon = (path: string) => (
  <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
    strokeWidth="1.7" viewBox="0 0 24 24" width="22"><path d={path} /></svg>
)
const plus = icon('M12 5v14M5 12h14')
const search = icon('M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM16 16l4 4')
const calendar = icon('M5 6h14v14H5zM5 10h14M9 4v4M15 4v4')
const home = icon('M4 11l8-7 8 7v9H4z')
const list = icon('M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1')

const sarah: FamPerson = { colour: 'violet', initials: 'S', key: 'sarah' }
const tom: FamPerson = { colour: 'blue', initials: 'T', key: 'tom' }
const mia: FamPerson = { colour: 'pink', initials: 'M', key: 'mia' }
const dan: FamPerson = { colour: 'green', initials: 'D', key: 'dan' }

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((name, index) => ({
  colours: index % 3 === 0 ? [] : index % 2 ? [tom.colour, mia.colour] : [sarah.colour],
  date: String(21 + index), key: name, label: `${name} ${21 + index}`, name, today: index === 3,
}))

const portrait = '../../../admin/public/family/helpers/basil-512.webp'

const shown: Record<string, () => ReactNode> = {
  FamBadge: () => <FamBadge count={3} />,
  FamButton: () => (
    <>
      <FamButton>Add to calendar</FamButton>
      <FamButton tone="strong">Allow</FamButton>
      <FamButton tone="quiet">Not now</FamButton>
      <FamButton tone="danger">Remove</FamButton>
      <FamButton size="compact" tone="quiet">Chat</FamButton>
    </>
  ),
  FamChoiceChips: () => (
    <FamChoiceChips chips={[
      { key: 'all', label: 'Everyone' }, { colour: tom.colour, key: 'tom', label: 'Tom' },
      { colour: mia.colour, key: 'mia', label: 'Mia' },
    ]} chosen="all" label="Whose week" onChoose={nothing} />
  ),
  FamDayStrip: () => <FamDayStrip chosen="Thu" days={days} label="This week" onChoose={nothing} />,
  FamDisc: () => (
    <>
      <FamDisc person={sarah} size="small" /><FamDisc person={tom} /><FamDisc person={mia} size="large" />
      <FamDisc person={dan} size="hero" />
    </>
  ),
  FamEmpty: () => <FamEmpty action={<FamButton>New list</FamButton>} title="No lists yet">Shopping goes here.</FamEmpty>,
  FamEntry: () => (
    <div className="fam-agenda">
      <FamEntry colour="blue" end="17:00" label="Swimming" onOpen={nothing} people={[tom]} place="Leisure centre"
        soon="in 20 min" start="16:00" title="Swimming" />
      <FamEntry clash="At the same time as Swimming" colour="pink" end="17:30" label="Dentist" onOpen={nothing}
        people={[mia, sarah]} start="16:30" title="Dentist" />
    </div>
  ),
  FamField: () => (
    <FamField icon={plus} onSubmit={nothing}>
      <input aria-label="Add an item" placeholder="Add an item" readOnly value="" />
      <FamRoundButton aria-label="Add" tone="action">{plus}</FamRoundButton>
    </FamField>
  ),
  FamHeader: () => (
    <FamHeader eyebrow="Thursday 24 December" title="Good morning, Sarah"><FamDisc person={sarah} size="large" /></FamHeader>
  ),
  FamHelperTile: () => (
    <div className="fam-helpers">
      <FamHelperTile imageUrl={portrait} job="Meals and recipes" name="Basil" onOpen={nothing} />
    </div>
  ),
  FamHours: () => (
    <FamHours days={[{
      entries: [
        {
          colour: 'sun', end: 9 * 60, key: 'school', label: 'School run', over: true, start: 8 * 60 + 30,
          time: '8:30', title: 'School run',
        },
        {
          colour: 'blue', end: 17 * 60, key: 'swimming', label: 'Swimming', onOpen: nothing, start: 16 * 60, time: '16:00',
          title: 'Swimming',
        },
        {
          clash: true, colour: 'pink', end: 17 * 60 + 30, key: 'dentist', label: 'Dentist', onOpen: nothing,
          start: 16 * 60 + 30, time: '16:30', title: 'Dentist',
        },
      ],
      heading: { date: '24', name: 'Thu' }, key: 'Thu', label: 'Thursday 24', shelf: [], today: true,
    }]} earlierLabel={(count) => `Earlier (${count})`} hourLabel={(hour) => `${hour}:00`} label="Thursday"
      nowMinutes={15 * 60 + 20} shelfLabel="All day" />
  ),
  FamJobCard: () => (
    <>
      <FamJobCard label="Feed the cat" on={false} onToggle={nothing} title="Feed the cat" />
      <FamJobCard label="Brush teeth" on onToggle={nothing} title="Brush teeth" />
    </>
  ),
  FamLink: () => <FamLink>Open the calendar</FamLink>,
  FamNotice: () => (
    <>
      <FamNotice action={<FamButton size="compact" tone="strong">Open</FamButton>} note="Swimming and Dentist, 16:30"
        tone="alert">Two things at once for Sarah</FamNotice>
      <FamNotice tone="info">Sarah and Dan can read this chat.</FamNotice>
      <FamNotice tone="good">All done for today.</FamNotice>
    </>
  ),
  FamPeople: () => <FamPeople people={[sarah, tom, mia, dan]} />,
  FamProgress: () => <FamProgress part={0.6} />,
  FamRoundButton: () => (
    <>
      <FamRoundButton aria-label="Search">{search}</FamRoundButton>
      <FamRoundButton aria-label="Search" tone="soft">{search}</FamRoundButton>
      <FamRoundButton aria-label="Add" tone="action">{plus}</FamRoundButton>
    </>
  ),
  FamRow: () => (
    <>
      <FamRow end={<FamBadge count={2} />} line="Mia: can we have pizza?" new onOpen={nothing}
        picture={<FamDisc person={mia} size="large" />} title="Mia" />
      <FamRow line="See you at four" onOpen={nothing} picture={<FamDisc person={tom} size="large" />} title="Tom" />
    </>
  ),
  FamRowIcon: () => <FamRowIcon>{calendar}</FamRowIcon>,
  FamSection: () => (
    <FamSection action={<FamLink>All lists</FamLink>} title="Shopping"><p className="fam-quiet">Three things left.</p></FamSection>
  ),
  FamSidebar: () => (
    <FamSidebar foot={null} label="Sections" mark={home} name="Nessie Family">
      <FamTab current icon={home} onOpen={nothing} spoken="Home">Home</FamTab>
      <FamTab count={2} current={false} icon={list} onOpen={nothing} spoken="Lists">Lists</FamTab>
    </FamSidebar>
  ),
  FamTab: () => <FamTab current icon={home} onOpen={nothing} spoken="Home">Home</FamTab>,
  FamTabBar: () => (
    <FamTabBar label="Sections">
      <FamTab current icon={home} onOpen={nothing} spoken="Home">Home</FamTab>
      <FamTab current={false} icon={calendar} onOpen={nothing} spoken="Calendar">Calendar</FamTab>
      <FamTab count={2} current={false} icon={list} onOpen={nothing} spoken="Lists">Lists</FamTab>
    </FamTabBar>
  ),
  FamTick: () => <><FamTick on={false} /><FamTick on /></>,
  FamTickRow: () => (
    <>
      <FamTickRow end={<FamDisc person={tom} size="small" />} late note="Yesterday" on={false} onOpen={nothing}
        onToggle={nothing} tickLabel="Bring PE kit" title="Bring PE kit" />
      <FamTickRow on onOpen={nothing} onToggle={nothing} tickLabel="Milk" title="Milk" />
    </>
  ),
  FamWarning: () => <span className="gallery-mark"><FamWarning /></span>,
}

export default shown
