import type { AgentListingItemSummary, AgentStoreItemGroup } from '@nessie/schemas'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../primitives/icons'
import {
  LEARNED_SECTIONS,
  groupItems,
  learnedSection,
  type LearnedSection,
} from './listing-view'

type ListingItemListProps<TItem extends AgentListingItemSummary> = {
  /** Opens on this group, scrolled into view. */
  initialGroup?: AgentStoreItemGroup | null
  /** Opens on this item, its text showing and scrolled into view — where a kept finding leads. */
  initialItemId?: string | null
  items: readonly TItem[]
  /** Called the first time an item's row is opened, so a reviewer's reading can be counted. */
  onOpened?: (item: TItem) => void
  /** The opened row's body: the text, and whatever the surface adds to it. */
  renderBody: (item: TItem) => ReactNode
  /** A small mark after a row's title — a reviewer's count of kept findings. */
  renderMark?: (item: TItem) => ReactNode
}

const SECTION_ORDER: Record<LearnedSection, number> = { examples: 1, lessons: 2, procedures: 0 }

/**
 * Everything a version holds, grouped in the one reading order — Instructions,
 * Documents, What it learned, Checklists, Schedules — each row opening in
 * place to its text. Shared by a listing's What's inside and a reviewer's
 * reading of a submission, so the two can never show a different agent.
 */
export const ListingItemList = <TItem extends AgentListingItemSummary>({
  initialGroup = null,
  initialItemId = null,
  items,
  onOpened,
  renderBody,
  renderMark,
}: ListingItemListProps<TItem>) => {
  const { t } = useTranslation('agentStore')
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(initialItemId && items.some((item) => item.id === initialItemId) ? [initialItemId] : []),
  )
  const groups = groupItems(items)
  const groupLabel: Record<AgentStoreItemGroup, string> = {
    checklists: t('listing.groupChecklists'),
    documents: t('listing.groupDocuments'),
    instructions: t('listing.groupInstructions'),
    learned: t('listing.groupLearned'),
    listing: t('publish.groupListing'),
    schedules: t('listing.groupSchedules'),
  }
  const sectionLabel: Record<LearnedSection, string> = {
    examples: t('listing.learnedExamples'),
    lessons: t('listing.learnedLessons'),
    procedures: t('listing.learnedProcedures'),
  }
  const detail = (item: TItem): string | null => {
    if (item.kind === 'identity') return t('listing.kindIdentity')
    if (item.kind === 'working_rules') return t('listing.kindWorkingRules')
    if (item.kind === 'document' && item.documentRole) {
      const role = {
        example: t('listing.roleExample'),
        experience: t('listing.roleExperience'),
        knowledge: t('listing.roleKnowledge'),
        procedure: t('listing.roleProcedure'),
        template: t('listing.roleTemplate'),
      }[item.documentRole]
      return item.folder ? `${role} · ${item.folder}` : role
    }
    return null
  }
  const toggle = (item: TItem) => {
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(item.id)) next.delete(item.id)
      else {
        next.add(item.id)
        onOpened?.(item)
      }
      return next
    })
  }
  const row = (item: TItem) => {
    const expanded = open.has(item.id)
    const subtitle = detail(item)
    return (
      <li
        data-item-kind={item.kind}
        data-testid={`listing-item-${item.id}`}
        key={item.id}
        ref={item.id === initialItemId ? (node) => node?.scrollIntoView({ block: 'start' }) : undefined}
      >
        <button
          aria-expanded={expanded}
          className={[
            'flex w-full items-center gap-2 px-3 py-2.5 text-left',
            'transition-colors hover:bg-[color:var(--overlay-weak)]',
            'pointer-coarse:min-h-11',
          ].join(' ')}
          data-testid="listing-item-toggle"
          onClick={() => toggle(item)}
          type="button"
        >
          <span className="shrink-0 text-[color:var(--tx3)]">
            <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size="xs" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm text-[color:var(--tx)]">{item.title}</span>
            {subtitle ? <span className="truncate text-xs text-[color:var(--tx3)]">{subtitle}</span> : null}
          </span>
          {renderMark ? renderMark(item) : null}
        </button>
        {expanded ? <div className="px-3 pb-3 pt-1">{renderBody(item)}</div> : null}
      </li>
    )
  }

  return (
    // One column that may shrink: a title is cut to the screen, it never widens it.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      {groups.map(({ group, items: groupRows }) => (
        <section
          data-testid={`listing-group-${group}`}
          id={`listing-group-${group}`}
          key={group}
          ref={group === initialGroup ? (node) => node?.scrollIntoView({ block: 'start' }) : undefined}
        >
          <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-[color:var(--tx)]">
            {groupLabel[group]}
            <span className="text-xs font-normal text-[color:var(--tx3)]">({groupRows.length})</span>
          </h3>
          {group === 'learned' ? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
              {LEARNED_SECTIONS
                .map((section) => ({ rows: groupRows.filter((item) => learnedSection(item) === section), section }))
                .filter((entry) => entry.rows.length > 0)
                .sort((left, right) => SECTION_ORDER[left.section] - SECTION_ORDER[right.section])
                .map((entry) => (
                  <div key={entry.section}>
                    <h4 className="mb-1 text-xs font-medium text-[color:var(--tx3)]">
                      {sectionLabel[entry.section]} ({entry.rows.length})
                    </h4>
                    <ul className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
                      {entry.rows.map(row)}
                    </ul>
                  </div>
                ))}
            </div>
          ) : (
            <ul className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
              {groupRows.map(row)}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}
