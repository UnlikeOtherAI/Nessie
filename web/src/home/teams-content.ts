import {
  faBook,
  faBoxesStacked,
  faBullhorn,
  faCalendarCheck,
  faCalendarDays,
  faCheck,
  faCoins,
  faEnvelope,
  faFileInvoice,
  faFileLines,
  faHandshake,
  faHeadset,
  faImage,
  faKey,
  faMagnifyingGlassChart,
  faPenToSquare,
  faPeopleGroup,
  faShieldHalved,
  faTableColumns,
  faTriangleExclamation,
  faTruck,
  faUserCheck,
  faUserPlus,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'

// "What they do all day": one line of work per team, five short stages and
// one sentence. `approve` marks where a person signs off; `rule` where rules
// set up front let it go ahead alone.

export type Stage = { label: string; icon: IconDefinition; kind?: 'approve' | 'rule' | 'done' }

export type Team = {
  id: string
  label: string
  icon: IconDefinition
  title: string
  /** The one sentence the line says, under it. */
  summary: string
  stages: Stage[]
}

export const teamsIntro = { kicker: 'What they do all day' }

export const teams: Team[] = [
  {
    id: 'sales',
    label: 'Sales',
    icon: faHandshake,
    title: 'Improve your sales.',
    summary: 'From a form filled in at midnight to a booked demo. You only approve the reply.',
    stages: [
      { label: 'Lead comes in', icon: faFileLines },
      { label: 'Researches', icon: faMagnifyingGlassChart },
      { label: 'Drafts the reply', icon: faEnvelope },
      { label: 'You approve', icon: faUserCheck, kind: 'approve' },
      { label: 'Meeting booked', icon: faCalendarCheck, kind: 'done' },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    icon: faBullhorn,
    title: 'Keep the drum beating.',
    summary: 'A release becomes a week of posts. You approve them once.',
    stages: [
      { label: 'Release ships', icon: faBullhorn },
      { label: 'Writes the posts', icon: faPenToSquare },
      { label: 'Picks the visuals', icon: faImage },
      { label: 'You approve', icon: faUserCheck, kind: 'approve' },
      { label: 'Week scheduled', icon: faCalendarCheck, kind: 'done' },
    ],
  },
  {
    id: 'support',
    label: 'Support',
    icon: faHeadset,
    title: 'Answers, from what you actually know.',
    summary: 'Questions at 2 a.m. answered from your own knowledge base.',
    stages: [
      { label: 'Customer writes', icon: faEnvelope },
      { label: 'Reads the order', icon: faBoxesStacked },
      { label: 'Checks your docs', icon: faBook },
      { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
      { label: 'Answered', icon: faCheck, kind: 'done' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    icon: faCoins,
    title: 'Close the books without the late nights.',
    summary: 'Overdue invoices chased every week, in your tone.',
    stages: [
      { label: 'Monday check', icon: faCalendarDays },
      { label: 'Finds overdue', icon: faFileInvoice },
      { label: 'Drafts reminders', icon: faEnvelope },
      { label: 'You approve', icon: faUserCheck, kind: 'approve' },
      { label: 'Money comes in', icon: faCoins, kind: 'done' },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    icon: faTruck,
    title: 'Keep things moving.',
    summary: 'Customers hear about a delay before they have to ask.',
    stages: [
      { label: 'Delay reported', icon: faTriangleExclamation },
      { label: 'Finds the orders', icon: faBoxesStacked },
      { label: 'Tells customers', icon: faEnvelope },
      { label: 'Updates the board', icon: faTableColumns, kind: 'rule' },
      { label: 'Nobody chases', icon: faCheck, kind: 'done' },
    ],
  },
  {
    id: 'hr',
    label: 'HR',
    icon: faPeopleGroup,
    title: 'Look after your people.',
    summary: 'A new hire’s first day ready before they arrive.',
    stages: [
      { label: 'Contract signed', icon: faUserPlus },
      { label: 'Sets up accounts', icon: faKey },
      { label: 'Sends the welcome', icon: faEnvelope },
      { label: 'Manager confirms', icon: faUserCheck, kind: 'approve' },
      { label: 'Day one ready', icon: faCalendarCheck, kind: 'done' },
    ],
  },
]
