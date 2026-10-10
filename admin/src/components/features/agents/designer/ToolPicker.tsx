import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  DesignerToolCatalogQuery,
  DesignerToolGroup,
  DesignerToolOption,
} from '../../../../facades/designer/tool-catalog'
import { isChecklistIncludedWithTickets, isToolEnabled } from '../../../../facades/designer/tool-catalog'
import { DEEP_CRM_TOOLS_ANCHOR } from '../../../../facades/integrations/deep-crm-hooks'
import { Switch } from '../../../primitives/Switch'
import { QueryState } from '../../../shared/QueryState'
import { revealDesignerControl } from './reveal-control'

/**
 * Tool picker for the agent designer. Renders the real org tool catalog
 * (builtin + connector tools) as collapsible groups with per-tool switches.
 * `toolState` is the sparse policy overlay; unset tools fall back to the
 * kind's default (builtin on, connector off).
 *
 * **Every group is closed at rest.** There are 116 builtins across sixteen
 * categories, so an open-by-default list buries the rest of the agent's
 * configuration under a page of switches nobody scrolled here to read. Closed,
 * the strip is an index: each row names its category and says how many of its
 * tools are on, which is the answer most visits need. Typing in the search box
 * opens every group that still has a match, so finding one tool never costs a
 * click through a section heading.
 *
 * A section may hold level-2 groups (DeepCRM: one section per team, DeepCRM's
 * own groups inside it). A level-2 header is the same header indented one
 * step, with a switch that moves the whole group: on when every row is on, off
 * when none is, and `mixed` in between — drawn, never rounded. Pressing it
 * turns the rows the viewer may move on, or off when they already all are.
 */

type ToolPickerProps = {
  groups: DesignerToolGroup[]
  onToggle: (toolKey: string, enabled: boolean) => void
  query: DesignerToolCatalogQuery
  /**
   * Show the switches, disabled. A viewer who cannot change a tool sees the
   * *same page* as one who can — same sections, same rows, same control in the
   * same place — with the control visibly not theirs to press. The read-only
   * view used to be a second component with its own grouping, its own cards,
   * status chips instead of switches and no search at all, so it read as a
   * different screen about a different thing.
   */
  readOnly?: boolean
  toolState: Record<string, boolean>
}

const matchesQuery = (tool: DesignerToolOption, query: string): boolean =>
  tool.label.toLowerCase().includes(query) ||
  tool.key.toLowerCase().includes(query) ||
  (tool.code?.toLowerCase().includes(query) ?? false) ||
  tool.description.toLowerCase().includes(query)

/** The group as search leaves it: only matching rows, only groups that still have one. */
const filterGroup = (group: DesignerToolGroup, query: string): DesignerToolGroup | null => {
  if (group.subgroups) {
    const subgroups = group.subgroups.flatMap((subgroup) => {
      const kept = filterGroup(subgroup, query)
      return kept ? [kept] : []
    })
    return subgroups.length > 0
      ? { ...group, subgroups, tools: subgroups.flatMap((subgroup) => subgroup.tools) }
      : null
  }
  const tools = group.tools.filter((tool) => matchesQuery(tool, query))
  return tools.length > 0 ? { ...group, tools } : null
}

/** Every group by id, unfiltered: a group switch always moves the whole group, not a search's slice of it. */
const groupsById = (groups: readonly DesignerToolGroup[]): Map<string, DesignerToolGroup> => {
  const byId = new Map<string, DesignerToolGroup>()
  const walk = (group: DesignerToolGroup) => {
    if (group.id) byId.set(group.id, group)
    group.subgroups?.forEach(walk)
  }
  groups.forEach(walk)
  return byId
}

const sectionAnchor = (group: DesignerToolGroup): string | undefined =>
  group.id ? `agent-tool-${group.id}` : undefined

const isDeepCrmSection = (group: DesignerToolGroup): boolean => group.id?.startsWith('deep-crm-') ?? false

/** A link lands on this group: its anchor, one of its rows, or the alias for every DeepCRM section. */
const isTargeted = (group: DesignerToolGroup, hash: string, level: 1 | 2): boolean => {
  if (!hash) return false
  if (level === 1 && hash === DEEP_CRM_TOOLS_ANCHOR && isDeepCrmSection(group)) return true
  if (sectionAnchor(group) === hash) return true
  return group.tools.some((tool) => `agent-tool-${tool.key}` === hash)
}

type GroupSwitchState = boolean | 'mixed'

export const groupSwitchState = (
  tools: readonly DesignerToolOption[],
  toolState: Record<string, boolean>,
): GroupSwitchState => {
  const on = tools.filter((tool) => isToolEnabled(tool, toolState)).length
  if (on === 0) return false
  return on === tools.length ? true : 'mixed'
}

/**
 * What pressing a group's switch writes: every row the viewer may move goes
 * on — or off, when each of them already is. For an owner that is the rule an
 * indeterminate checkbox follows (mixed turns on, on turns off); a member moves
 * the standard rows only, and the explicit ones keep their owner's verdict.
 */
export const groupSwitchChanges = (
  tools: readonly DesignerToolOption[],
  toolState: Record<string, boolean>,
): { enabled: boolean; key: string }[] => {
  const movable = tools.filter((tool) => !tool.locked && !isChecklistIncludedWithTickets(tool, toolState))
  const enabled = !movable.every((tool) => isToolEnabled(tool, toolState))
  return movable
    .filter((tool) => isToolEnabled(tool, toolState) !== enabled)
    .map((tool) => ({ enabled, key: tool.key }))
}

type ToolGroupSectionProps = {
  group: DesignerToolGroup
  hash: string
  isFiltering: boolean
  level: 1 | 2
  onToggle: (toolKey: string, enabled: boolean) => void
  readOnly: boolean
  toolState: Record<string, boolean>
  unfiltered: Map<string, DesignerToolGroup>
}

const Chevron = ({ expanded }: { expanded: boolean }) => (
  <svg
    aria-hidden="true"
    className={[
      'h-3.5 w-3.5 flex-shrink-0 text-[color:var(--tx3)] transition-transform',
      expanded ? 'rotate-90' : '',
    ].join(' ')}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    viewBox="0 0 24 24"
  >
    <path d="M9 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const ToolRow = ({
  onToggle,
  readOnly,
  tool,
  toolState,
}: {
  onToggle: (toolKey: string, enabled: boolean) => void
  readOnly: boolean
  tool: DesignerToolOption
  toolState: Record<string, boolean>
}) => {
  const { t } = useTranslation('agents')
  const enabled = isToolEnabled(tool, toolState)
  const included = isChecklistIncludedWithTickets(tool, toolState)
  const inert = readOnly || tool.locked === true || included
  // An explicit DeepCRM row says why it is off, and only while it is.
  const caption = included ? t('overhaul.checklistIncluded') : tool.deepCrm?.access === 'explicit' && !enabled
    ? t(tool.deepCrm.stale ? 'deepCrm.staleGrant' : 'deepCrm.explicitCaption')
    : null
  const captionId = caption ? `agent-tool-${tool.key}-caption` : undefined
  const code = tool.kind === 'builtin' ? tool.key : tool.code

  return (
    <div
      className="flex items-center gap-3 rounded-md px-1 py-2 transition-colors hover:bg-[var(--overlay-weak)]"
      id={`agent-tool-${tool.key}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="min-w-0 break-words text-sm text-[var(--tx)]">{tool.label}</span>
          {code ? (
            <code className="min-w-0 break-all text-[10px] text-[color:var(--tx3)]">{code}</code>
          ) : null}
        </div>
        <div className="mt-0.5 line-clamp-2 text-xs text-[color:var(--tx3)]">
          {tool.description}
          {tool.projectDelegatedOnly
            ? ` ${t('overhaul.projectDelegatedOnly')}`
            : ''}
        </div>
        {caption ? (
          <div
            className={[
              'mt-0.5 text-xs',
              // Waiting for a grant is the ordinary state of an explicit tool;
              // a grant DeepCRM's change undid is news.
              tool.deepCrm?.stale ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]',
            ].join(' ')}
            id={captionId}
          >
            {caption}
          </div>
        ) : null}
      </div>
      <Switch
        checked={enabled}
        describedBy={captionId}
        disabled={inert}
        label={
          inert
            ? t(enabled ? 'designer.tools.enabled' : 'designer.tools.disabled', { name: tool.label })
            : t(enabled ? 'designer.tools.disable' : 'designer.tools.enable', { name: tool.label })
        }
        onChange={(next) => onToggle(tool.key, next)}
      />
    </div>
  )
}

const ToolGroupSection = ({
  group,
  hash,
  isFiltering,
  level,
  onToggle,
  readOnly,
  toolState,
  unfiltered,
}: ToolGroupSectionProps) => {
  const { t } = useTranslation('agents')
  // A link that names this group or one of its rows opens it on arrival;
  // otherwise it is closed at rest like every section.
  const [open, setOpen] = useState(() => isTargeted(group, hash, level))
  const enabledCount = group.tools.filter((tool) => isToolEnabled(tool, toolState)).length
  // A search result is not a section a person opened, so it expands without
  // touching the group's own state: clearing the box returns the list to
  // exactly the sections they had opened themselves.
  const expanded = isFiltering || open
  const label = group.translationKey
    ? t(`overhaul.toolCategories.${group.translationKey}.label`)
    : group.name
  const description = group.descriptionKey
    ? t(group.descriptionKey)
    : group.translationKey && group.description
      ? t(`overhaul.toolCategories.${group.translationKey}.description`)
      : group.description
  const count = t('designer.tools.enabledCount', { enabled: enabledCount, total: group.tools.length })
  const panelId = group.id ? `${group.id}-panel` : undefined
  const headerId = group.id ? `${group.id}-header` : undefined

  const rows = expanded ? (
    <div
      aria-labelledby={headerId}
      className={level === 1 ? 'border-t border-[color:var(--sep)] px-3 py-1.5' : 'pb-1.5 pl-6 pr-1'}
      id={panelId}
      role={group.id ? 'region' : undefined}
    >
      {group.subgroups ? (
        <div className="grid gap-1 py-1">
          {group.subgroups.map((subgroup) => (
            <ToolGroupSection
              group={subgroup}
              hash={hash}
              isFiltering={isFiltering}
              key={subgroup.id ?? subgroup.name}
              level={2}
              onToggle={onToggle}
              readOnly={readOnly}
              toolState={toolState}
              unfiltered={unfiltered}
            />
          ))}
        </div>
      ) : (
        group.tools.map((tool) => (
          <ToolRow key={tool.key} onToggle={onToggle} readOnly={readOnly} tool={tool} toolState={toolState} />
        ))
      )}
    </div>
  ) : null

  if (level === 1) {
    return (
      <div className="tool-picker-group rounded-lg border border-[color:var(--sep)]" id={sectionAnchor(group)}>
        <button
          aria-controls={panelId}
          aria-expanded={expanded}
          className={[
            'flex w-full items-center justify-between gap-3 px-3 py-2.5',
            'text-left transition-colors hover:bg-[var(--overlay-weak)]',
          ].join(' ')}
          id={headerId}
          onClick={() => setOpen((previous) => !previous)}
          type="button"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Chevron expanded={expanded} />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-[var(--tx)]">{label}</span>
              {description ? (
                <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{description}</span>
              ) : null}
            </span>
          </div>
          <span className="flex-shrink-0 text-xs text-[color:var(--tx3)]">{count}</span>
        </button>
        {rows}
      </div>
    )
  }

  // Level 2: the same header one step in, with the group's own switch beside
  // it. On a phone the count and the switch wrap under the label.
  const whole = (group.id ? unfiltered.get(group.id) : undefined) ?? group
  const switchState = groupSwitchState(whole.tools, toolState)
  const lockedCount = whole.tools.filter((tool) => tool.locked).length
  const movable = whole.tools.some((tool) => !tool.locked && !isChecklistIncludedWithTickets(tool, toolState))
  const switchLabel = readOnly || !movable
    ? t('deepCrm.groupState', {
      enabled: whole.tools.filter((tool) => isToolEnabled(tool, toolState)).length,
      group: group.name,
      total: whole.tools.length,
    })
    : t(switchState === true ? 'deepCrm.disableGroup' : 'deepCrm.enableGroup', { group: group.name })

  return (
    <div id={sectionAnchor(group)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-1 py-1.5 hover:bg-[var(--overlay-weak)]">
        <button
          aria-controls={panelId}
          aria-expanded={expanded}
          aria-label={`${group.name}, ${count}`}
          className="flex min-w-[min(100%,12rem)] flex-1 items-center gap-2 text-left"
          id={headerId}
          onClick={() => setOpen((previous) => !previous)}
          type="button"
        >
          <Chevron expanded={expanded} />
          <span className="min-w-0 break-words text-sm font-medium text-[var(--tx)]">{group.name}</span>
        </button>
        {group.switchable ? (
          <span className="ml-auto flex items-center gap-3">
            <span className="text-xs text-[color:var(--tx3)]">{count}</span>
            <Switch
              checked={switchState}
              disabled={readOnly || !movable}
              label={switchLabel}
              onChange={() => {
                for (const change of groupSwitchChanges(whole.tools, toolState)) {
                  onToggle(change.key, change.enabled)
                }
              }}
            />
          </span>
        ) : (
          <span className="ml-auto text-xs text-[color:var(--tx3)]">{count}</span>
        )}
        {!readOnly && lockedCount > 0 ? (
          <p className="w-full pl-5 text-xs text-[color:var(--tx3)]">
            {t('deepCrm.groupOwnerOnly', { count: lockedCount })}
          </p>
        ) : null}
      </div>
      {rows}
    </div>
  )
}

export const ToolPicker = ({
  groups,
  onToggle,
  query,
  readOnly = false,
  toolState,
}: ToolPickerProps) => {
  const { t } = useTranslation('agents')
  const [search, setSearch] = useState('')
  // The address a person arrived by (`#agent-tool-…`): the one link-driven
  // opening, read once so a later hash change never reopens a closed section.
  const [hash] = useState(() => decodeURIComponent(
    (typeof window === 'undefined' ? '' : window.location?.hash ?? '').replace(/^#/, ''),
  ))
  const revealed = useRef(false)
  const normalizedQuery = search.trim().toLowerCase()

  const visibleGroups = useMemo(() => {
    if (!normalizedQuery) return groups
    return groups.flatMap((group) => {
      const kept = filterGroup(group, normalizedQuery)
      return kept ? [kept] : []
    })
  }, [groups, normalizedQuery])
  const unfiltered = useMemo(() => groupsById(groups), [groups])

  // Scroll the linked row or section into view once it has rendered — the
  // DeepCRM sections arrive with their own read, after the picker mounts.
  useEffect(() => {
    if (revealed.current || !hash.startsWith('agent-tool-')) return
    const target = hash === DEEP_CRM_TOOLS_ANCHOR
      ? groups.find(isDeepCrmSection)
      : undefined
    const id = target ? sectionAnchor(target) : hash
    if (!id || !document.getElementById(id)) return
    revealed.current = true
    revealDesignerControl(id)
  }, [groups, hash])

  return (
    <QueryState
      className="py-4"
      emptyLabel={t('designer.tools.noneRegistered')}
      errorLabel={t('designer.tools.loadFailed')}
      isEmpty={groups.length === 0}
      loadingLabel={t('designer.tools.loading')}
      query={query}
    >
      {() => (
        <div className="grid gap-2">
          <input
            autoComplete="off"
            className="admin-input"
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('designer.tools.search')}
            type="search"
            value={search}
          />
          {visibleGroups.length === 0 ? (
            <div className="py-4 text-center text-sm text-[color:var(--tx3)]">
              {t('designer.tools.noMatches', { query: search.trim() })}
            </div>
          ) : (
            visibleGroups.map((group) => (
              <ToolGroupSection
                group={group}
                hash={hash}
                isFiltering={normalizedQuery.length > 0}
                key={group.id ?? group.name}
                level={1}
                onToggle={onToggle}
                readOnly={readOnly}
                toolState={toolState}
                unfiltered={unfiltered}
              />
            ))
          )}
        </div>
      )}
    </QueryState>
  )
}
