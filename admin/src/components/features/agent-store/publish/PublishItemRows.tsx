import type { AgentStoreItemGroup, AgentStoreVersionItem } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../../primitives/icons'
import { groupPublishItems, publishItemMark, type PublishItemMark } from './publish-view'

type PublishItemRowsProps = {
  items: readonly AgentStoreVersionItem[]
  onSelect: (itemId: string) => void
  /** Where the selected item's panel is drawn when the layout has one column: under its row. */
  renderInline: ((item: AgentStoreVersionItem) => ReactNode) | null
  selectedId: string | null
}

const MARK_ICON: Record<PublishItemMark, IconName> = {
  busy: 'loader',
  clean: 'check',
  decide: 'circleHelp',
  excluded: 'minus',
  fix: 'circleAlert',
  unprepared: 'shieldAlert',
}

const MARK_COLOUR: Record<PublishItemMark, string> = {
  busy: 'text-[color:var(--tx3)]',
  clean: 'text-[color:var(--success-text)]',
  decide: 'text-[color:var(--warning-text)]',
  excluded: 'text-[color:var(--tx3)]',
  fix: 'text-[color:var(--danger-text)]',
  unprepared: 'text-[color:var(--danger-text)]',
}

/**
 * The prepared version's items, grouped as a listing shows them with the
 * listing's own words first. A row is its state in a mark, its title, and how
 * many findings it carries — the list a publisher works down.
 */
export const PublishItemRows = ({ items, onSelect, renderInline, selectedId }: PublishItemRowsProps) => {
  const { t } = useTranslation('agentStore')
  const groupLabel: Record<AgentStoreItemGroup, string> = {
    checklists: t('publish.groupChecklists'),
    documents: t('publish.groupDocuments'),
    instructions: t('publish.groupInstructions'),
    learned: t('publish.groupLearned'),
    listing: t('publish.groupListing'),
    schedules: t('publish.groupSchedules'),
  }
  const markLabel: Record<PublishItemMark, string> = {
    busy: t('publish.markBusy'),
    clean: t('publish.markClean'),
    decide: t('publish.markDecide'),
    excluded: t('publish.markExcluded'),
    fix: t('publish.markFix'),
    unprepared: t('publish.markUnprepared'),
  }

  return (
    // Its own height, at the top: beside a taller panel the groups must not spread to fill the row.
    <nav
      aria-label={t('publish.itemsLabel')}
      className="grid min-w-0 content-start gap-5 self-start"
      data-testid="publish-items"
    >
      {groupPublishItems(items).map(({ group, items: rows }) => (
        <section className="min-w-0" data-testid={`publish-items-${group}`} key={group}>
          <h3 className="mb-1 text-xs font-medium text-[color:var(--tx3)]">{groupLabel[group]}</h3>
          <ul className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
            {rows.map((item) => {
              const mark = publishItemMark(item)
              const selected = item.id === selectedId
              const open = item.findings.filter((finding) =>
                finding.requirement === 'fix' || (finding.requirement === 'decide' && finding.decision === null)).length
              return (
                <li data-mark={mark} data-testid={`publish-item-${item.id}`} key={item.id}>
                  <button
                    aria-current={selected ? 'true' : undefined}
                    className={[
                      'flex min-w-0 w-full items-center gap-2 px-2 py-2 text-left text-sm transition-colors',
                      'pointer-coarse:min-h-11',
                      selected ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--overlay-weak)]',
                    ].join(' ')}
                    data-testid="publish-item-select"
                    onClick={() => onSelect(item.id)}
                    type="button"
                  >
                    <span className={`shrink-0 ${MARK_COLOUR[mark]} ${mark === 'busy' ? 'animate-spin' : ''}`}>
                      <Icon name={MARK_ICON[mark]} size="sm" title={markLabel[mark]} />
                    </span>
                    <span
                      className={[
                        'min-w-0 flex-1 truncate',
                        item.included ? 'text-[color:var(--tx)]' : 'text-[color:var(--tx3)] line-through',
                      ].join(' ')}
                    >
                      {item.kind === 'listing' ? t('publish.listingItemTitle') : item.title}
                    </span>
                    {open > 0 ? (
                      <span className={`shrink-0 text-xs font-medium ${MARK_COLOUR[mark]}`}>{open}</span>
                    ) : null}
                  </button>
                  {selected && renderInline ? <div className="px-2 pb-4 pt-2">{renderInline(item)}</div> : null}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </nav>
  )
}
