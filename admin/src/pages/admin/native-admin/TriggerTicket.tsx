import { useResearchChoices } from '../../../components/features/triggers/BoardResearchFields'
import { startColumnsOf, useTicketTriggerFields } from '../../../components/features/triggers/TicketTriggerFields'
import { columnEndsWork, TICKET_FOLLOW_KIND_OPTIONS } from '../../../components/features/triggers/ticket-trigger-form'
import { projectBoardColumnName, projectBoardName } from '../../../facades/boards/board-name-presentation'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'
import { type TriggerPanel } from './TriggerFields'
import { TriggerSheet } from './TriggerSheet'

export function TicketFields(panel: TriggerPanel) {
  const { form, setForm, targetChannel, privateTicket, edit, fieldErrors } = panel.editor
  const data = useTicketTriggerFields({ form, projectId: targetChannel?.projectId ?? null,
    privateHome: privateTicket, setForm })
  const { t, ticket, projects, boards, types, mirrored, manual, combined, legacy, toggle, columns } = data
  const patch: typeof data.patch = next => { edit.touchNative(!!next.instructions); data.patch(next) }
  const items = [...panel.items]
  const error = (field: string) => {
    const label = fieldErrors[field]
    if (label) items.push({ id: 'error-' + field, kind: 'notice', label, tone: 'danger' })
  }
  if (privateTicket) items.push(pick<string>('project', t('ticket.workProject'), ticket.projectId ?? '',
    [{ value: '', label: t('ticket.chooseWorkProject') }, ...projects.map(p => ({ value: p.id, label: p.name }))],
    projectId => patch({ projectId, boardId: '', boardResearch: null, typeIds: [], endOnColumnIds: [], pickupColumnIds: [] })),
  { id: 'private', kind: 'notice', label: t('ticket.privateAssignmentHint') })
  items.push(pick<string>('board', t('ticket.board'), ticket.boardId, boards.map(b => ({
    value: b.id, label: projectBoardName(b, t),
  })), boardId => patch({ boardId, boardResearch: null, typeIds: [], endOnColumnIds: [],
    pickupColumnIds: privateTicket || manual ? [] : startColumnsOf(boards.find(board => board.id === boardId)) }),
  t('ticket.noBoard')))
  error('boardId')
  if (!privateTicket && !ticket.boardResearch) items.push(pick('admission', t('ticket.facts.startsWork'),
    ticket.admission ?? 'legacy', [
      { value: 'legacy', label: t('ticket.either') }, { value: 'manual', label: t('ticket.manual') },
      { value: 'assignment_and_column', label: t('ticket.both') },
    ] as const, admission => patch({
      admission, typeIds: admission === 'legacy' ? ticket.typeIds
        : ticket.typeIds.filter(id => !types.some(type => type.id === id && type.role === 'epic')),
      assignOnPickup: false, onAssignment: admission !== 'manual',
      pickupColumnIds: admission === 'manual' ? [] : ticket.pickupColumnIds,
    })))
  error('admission')
  if (types.length) items.push({ id: 'types', kind: 'row', label: t('ticket.typesTitle'),
    detail: t(legacy ? 'ticket.typesHint' : 'ticket.noEpics') })
  for (const type of types.filter(row => legacy || row.role !== 'epic')) {
    const checked = ticket.typeIds.includes(type.id)
    items.push({ id: 'type-' + type.id, kind: 'switchRow', checked, label: type.name,
      run: () => patch({ typeIds: toggle(ticket.typeIds, type.id, !checked) }) })
  }
  error('typeIds')
  if (legacy) items.push({ id: 'assigned', kind: 'switchRow', label: t('ticket.onAssignment'),
    checked: ticket.onAssignment,
      run: privateTicket ? undefined : () => patch({ onAssignment: !ticket.onAssignment }) })
  error('onAssignment')
  if (!privateTicket && !manual) {
    items.push({ id: 'start', kind: 'row', label: t('ticket.startWorkTitle'),
      detail: t(combined ? 'ticket.bothHint' : 'ticket.startWorkHint') })
    for (const column of columns) {
      const checked = ticket.pickupColumnIds.includes(column.id)
      const ends = columnEndsWork(ticket, column)
      items.push({ id: 'start-' + column.id, kind: 'switchRow', label: projectBoardColumnName(column, t), checked,
        detail: t(ends ? 'ticket.endsWorkCannotStart' : 'ticket.categories.' + column.category),
        run: ends && !checked ? undefined : () => patch({
          pickupColumnIds: toggle(ticket.pickupColumnIds, column.id, !checked),
        }) })
    }
    if (legacy && !ticket.onAssignment && !ticket.pickupColumnIds.length) items.push({ id: 'no-start', kind: 'notice',
      label: t('ticket.noStartColumn') })
    if (legacy) items.push({ id: 'pickup', kind: 'switchRow', label: t('ticket.assignSwitch'),
      detail: t('ticket.assignDescription'), checked: ticket.assignOnPickup,
      run: () => patch({ assignOnPickup: !ticket.assignOnPickup }) })
    error('pickup')
  }
  const rest: AdminItem[] = [{ id: 'wake', kind: 'row', label: t('ticket.wakeTitle'), detail: t('ticket.wakeHint') }]
  for (const { kind } of TICKET_FOLLOW_KIND_OPTIONS) {
    const checked = ticket.followKinds.includes(kind)
    rest.push({ id: 'wake-' + kind, kind: 'switchRow', checked, label: t('ticket.followKinds.' + kind),
      run: () => patch({ followKinds: toggle(ticket.followKinds, kind, !checked) }) })
  }
  rest.push({ id: 'source-events', kind: 'switchRow', checked: ticket.includeSourceEvents, label: t('ticket.sourceEvents'),
    detail: t('ticket.sourceEventsDescription'), run: () => patch({ includeSourceEvents: !ticket.includeSourceEvents }) })
  if (mirrored.length) rest.push({ id: 'mirrors', kind: 'notice',
    label: t('ticket.mirroredBoards', { providers: mirrored.join(', ') }) })
  rest.push({ id: 'end', kind: 'row', label: t('ticket.endWorkTitle'), detail: t('ticket.endWorkHint') },
    { id: 'todo', kind: 'switchRow', label: t('ticket.anyTodoColumn'), checked: ticket.endOnTodo,
      run: () => patch({ endOnTodo: !ticket.endOnTodo }) },
    { id: 'done', kind: 'switchRow', label: t('ticket.anyDoneColumn'), checked: ticket.endOnDone,
      run: () => patch({ endOnDone: !ticket.endOnDone }) })
  for (const column of columns.filter(row => row.category === 'in_progress' || row.category === 'review')) {
    const checked = ticket.endOnColumnIds.includes(column.id)
    rest.push({ id: 'end-' + column.id, kind: 'switchRow', checked, label: projectBoardColumnName(column, t),
      run: ticket.pickupColumnIds.includes(column.id) ? undefined
        : () => patch({ endOnColumnIds: toggle(ticket.endOnColumnIds, column.id, !checked) }) })
  }
  for (const key of ['boardResearch', 'follow', 'endOn']) error(key)
  rest.push(textField('instructions', t('ticket.instructions.title'), ticket.instructions.general,
    general => patch({ instructions: { general } }),
    { kind: 'area', detail: t('ticket.instructions.hint'), error: fieldErrors.instructions }))
  if (legacy && !privateTicket) return <Research {...panel} items={items} rest={rest} data={{ ...data, patch }} />
  return <TriggerSheet {...panel} items={[...items, ...rest]} />
}

function Research({ data, rest, ...panel }: TriggerPanel & {
  data: ReturnType<typeof useTicketTriggerFields>; rest: AdminItem[]
}) {
  const { ticket, columns, toggle } = data
  const value = ticket.boardResearch
  const { t, enabled, patch, options, tools, readyRules, failed } = useResearchChoices({
    agentId: panel.editor.form.agentId, boardId: ticket.boardId, value,
    onChange: boardResearch => data.patch({ boardResearch }),
  })
  const items: AdminItem[] = [...panel.items, { id: 'research', kind: 'switchRow', label: t('ticket.research.enable'),
    checked: enabled, detail: t('ticket.research.hint'), run: () => data.patch({ boardResearch: enabled ? null : {
      coordinatorAgentId: '', readyTriggerId: '', readyColumnId: columns.find(c => c.category === 'review')?.id ?? '',
      crmRegistryEntryIds: [], crmReadRegistryEntryIds: [], localOnly: true, dossierIndexing: 'none',
    } }) }]
  if (value) {
    items.push({ id: 'authority', kind: 'notice', label: t('ticket.research.authority') },
      pick<string>('coordinator', t('ticket.research.coordinator'), value.coordinatorAgentId,
        [{ value: '', label: t('ticket.research.chooseAgent') }, ...options.map(a => ({ value: a.id, label: a.name }))],
        coordinatorAgentId => patch({ coordinatorAgentId, readyTriggerId: '' })),
      pick<string>('column', t('ticket.research.reviewColumn'), value.readyColumnId, [
        { value: '', label: t('ticket.research.chooseColumn') },
        ...columns.filter(c => c.category === 'review').map(c => ({ value: c.id, label: c.name })),
      ], readyColumnId => patch({ readyColumnId, readyTriggerId: '' })),
      pick('rule', t('ticket.research.reviewRule'), value.readyTriggerId, [
        { value: '', label: t('ticket.research.chooseRule') },
        ...readyRules.map(rule => ({ value: rule.id, label: rule.name ?? t('ticket.research.unnamedRule') })),
      ], readyTriggerId => patch({ readyTriggerId })),
      { id: 'tools', kind: 'notice', label: t('ticket.research.toolsHint') })
    for (const tool of tools) {
      const id = tool.registryEntryId
      const checked = value.crmRegistryEntryIds.includes(id)
      const read = value.crmReadRegistryEntryIds.includes(id)
      items.push({ id: 'tool-' + id, kind: 'switchRow', label: tool.description || tool.name, checked,
        run: !tool.enabled || tool.stale ? undefined : () => patch({
          crmRegistryEntryIds: toggle(value.crmRegistryEntryIds, id, !checked),
          crmReadRegistryEntryIds: checked ? toggle(value.crmReadRegistryEntryIds, id, false)
          : value.crmReadRegistryEntryIds,
        }) })
      if (checked) items.push({ id: 'read-' + id, kind: 'switchRow', label: t('ticket.research.readbackTool'),
        checked: read, run: tool.enabled && !tool.stale && tool.readOnly ? () => patch({
          crmReadRegistryEntryIds: toggle(value.crmReadRegistryEntryIds, id, !read),
        }) : undefined })
    }
    if (failed) items.push({ id: 'research-error', kind: 'notice', tone: 'danger', label: t('ticket.research.loadFailed') })
    items.push({ id: 'indexing', kind: 'notice', label: t('ticket.research.indexing') },
      { id: 'local', kind: 'notice', label: t('ticket.research.local') })
  }
  return <TriggerSheet {...panel} items={[...items, ...rest]} />
}
