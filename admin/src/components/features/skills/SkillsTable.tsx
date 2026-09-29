import { faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import type { SkillRecord } from '@nessie/schemas'

import { usePrewarm, prewarmRowHandlers } from '../../../navigation/prewarm'
import { Pill } from '../../primitives/Pill'
import { Skeleton } from '../../primitives/Skeleton'
import { ExpandableTable } from '../../shared/ExpandableTable'

type SkillsTableProps = {
  emptyMessage: string
  isLoading: boolean
  onOpen: (skillId: string) => void
  skills: SkillRecord[]
}

const SKELETON_ROWS = 4
// Name and description, kind, tools, on for, chevron.
const COLUMN_COUNT = 5

const TableFrame = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation('skills')
  return (
    <ExpandableTable
      className="overflow-hidden rounded-xl border border-[color:var(--sep)]"
      expandable={false}
      label={t('table.label')}
    >
      <table className="admin-table w-full border-collapse" data-layout="fixed">{children}</table>
    </ExpandableTable>
  )
}

const HeaderRow = () => {
  const { t } = useTranslation('skills')
  // Headers and the narrow cells never wrap: the skill column carries `w-full
  // max-w-0`, so every other column takes its content's intrinsic width and
  // the name absorbs the slack.
  const head = [
    'whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.12em]',
    'text-[color:var(--tx3)]',
  ].join(' ')
  return (
    <thead>
      <tr className="border-b border-[color:var(--sep)]">
        <th className={`${head} pl-4`} scope="col">{t('table.skill')}</th>
        <th className={`${head} hidden sm:table-cell`} scope="col">{t('table.kind')}</th>
        <th className={`${head} hidden sm:table-cell`} scope="col">{t('table.tools')}</th>
        <th className={head} scope="col">{t('table.onFor')}</th>
        <th className="w-9" scope="col"><span className="sr-only">{t('table.open')}</span></th>
      </tr>
    </thead>
  )
}

/** The directory as a table: what each skill is, where it comes from, what it asks for, how many agents follow it. */
export const SkillsTable = ({ emptyMessage, isLoading, onOpen, skills }: SkillsTableProps) => {
  const { t } = useTranslation('skills')
  const prewarm = usePrewarm()

  if (isLoading) {
    return (
      <TableFrame>
        <HeaderRow />
        <tbody>
          <tr>
            <td className="px-4 py-4" colSpan={COLUMN_COUNT}><Skeleton count={SKELETON_ROWS} variant="list" /></td>
          </tr>
        </tbody>
      </TableFrame>
    )
  }

  if (skills.length === 0) {
    return (
      <TableFrame>
        <HeaderRow />
        <tbody>
          <tr>
            <td className="px-4 py-12 text-center text-sm text-[color:var(--tx3)]" colSpan={COLUMN_COUNT}>
              {emptyMessage}
            </td>
          </tr>
        </tbody>
      </TableFrame>
    )
  }

  return (
    <TableFrame>
      <HeaderRow />
      <tbody>
        {skills.map((skill) => (
          <tr
            className="cursor-pointer"
            data-testid="skill-row"
            key={skill.id}
            onClick={() => onOpen(skill.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen(skill.id)
              }
            }}
            tabIndex={0}
            {...prewarmRowHandlers(prewarm, `/admin/skills/${skill.id}`)}
          >
            <td className="w-full min-w-0 max-w-0 py-2.5 pl-4 pr-3 align-middle">
              <span className="block truncate text-sm font-medium text-[color:var(--tx)]">{skill.name}</span>
              <span className="block truncate text-xs text-[color:var(--tx3)]">{skill.description}</span>
            </td>
            <td className="hidden whitespace-nowrap px-3 py-2.5 align-middle sm:table-cell">
              <Pill radius="chip" size="sm" uppercase={false}>
                {skill.kind === 'curated' ? t('kind.curated') : t('kind.custom')}
              </Pill>
            </td>
            <td className="hidden whitespace-nowrap px-3 py-2.5 align-middle text-sm text-[color:var(--tx2)] sm:table-cell">
              {skill.toolIds.length === 0 ? t('table.noTools') : t('table.toolCount', { count: skill.toolIds.length })}
            </td>
            <td className="whitespace-nowrap px-3 py-2.5 align-middle text-sm text-[color:var(--tx2)]" data-testid="skill-row-on-for">
              {t('table.agentCount', { count: skill.enabledAgentCount })}
            </td>
            <td className="w-9 py-2.5 pl-0 pr-3 text-right align-middle text-[color:var(--tx3)]">
              <FontAwesomeIcon icon={faChevronRight} />
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  )
}
