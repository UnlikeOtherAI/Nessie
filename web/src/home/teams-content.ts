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
import { useMemo } from 'react'

import { useCopy, type Catalogs } from '../i18n/catalog'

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

type StageShape = Pick<Stage, 'icon' | 'kind'>
type TeamId = keyof Catalogs['hero']['departments']['teams']

// The structure of each line; the words live in the hero catalog, keyed by id.
const structure: { id: TeamId; icon: IconDefinition; stages: StageShape[] }[] = [
  {
    id: 'sales',
    icon: faHandshake,
    stages: [
      { icon: faFileLines },
      { icon: faMagnifyingGlassChart },
      { icon: faEnvelope },
      { icon: faUserCheck, kind: 'approve' },
      { icon: faCalendarCheck, kind: 'done' },
    ],
  },
  {
    id: 'marketing',
    icon: faBullhorn,
    stages: [
      { icon: faBullhorn },
      { icon: faPenToSquare },
      { icon: faImage },
      { icon: faUserCheck, kind: 'approve' },
      { icon: faCalendarCheck, kind: 'done' },
    ],
  },
  {
    id: 'support',
    icon: faHeadset,
    stages: [
      { icon: faEnvelope },
      { icon: faBoxesStacked },
      { icon: faBook },
      { icon: faShieldHalved, kind: 'rule' },
      { icon: faCheck, kind: 'done' },
    ],
  },
  {
    id: 'finance',
    icon: faCoins,
    stages: [
      { icon: faCalendarDays },
      { icon: faFileInvoice },
      { icon: faEnvelope },
      { icon: faUserCheck, kind: 'approve' },
      { icon: faCoins, kind: 'done' },
    ],
  },
  {
    id: 'operations',
    icon: faTruck,
    stages: [
      { icon: faTriangleExclamation },
      { icon: faBoxesStacked },
      { icon: faEnvelope },
      { icon: faTableColumns, kind: 'rule' },
      { icon: faCheck, kind: 'done' },
    ],
  },
  {
    id: 'hr',
    icon: faPeopleGroup,
    stages: [
      { icon: faUserPlus },
      { icon: faKey },
      { icon: faEnvelope },
      { icon: faUserCheck, kind: 'approve' },
      { icon: faCalendarCheck, kind: 'done' },
    ],
  },
]

/** The homepage's departments: the structure above joined with the catalog's words. */
export const useTeams = (): Team[] => {
  const { teams } = useCopy('hero').departments
  return useMemo(
    () =>
      structure.map(({ id, icon, stages }) => {
        const words = teams[id]
        return {
          id,
          icon,
          label: words.label,
          title: words.title,
          summary: words.summary,
          stages: stages.map((stage, i) => ({ ...stage, label: words.stages[i] as string })),
        }
      }),
    [teams],
  )
}
