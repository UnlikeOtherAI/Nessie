import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { workflowStarters } from '@nessie/schemas'
import type { AdminPublisher, AdminItem } from '../../../lib/native-admin-presentation'
import { useWorkflowV2, workflowRunControls } from '../../workflow-designer/WorkflowV2Page'
import { useWorkflowBinding } from '../../../components/features/workflow-designer/WorkflowEntityPicker'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import { WorkflowDiagram } from './WorkflowDiagram'

export type WorkflowEditor = ReturnType<typeof useWorkflowV2>

function ticketControls(state: WorkflowEditor): AdminItem[] {
  const { t, ticketId, chooseTicket, plan, showUnits, setShowUnits, loadPlan, perform } = state
  const items: AdminItem[] = [
    textField('ticket', t('v2.ticket'), ticketId, chooseTicket),
    { id: 'load', kind: 'button', label: t('v2.load'), disabled: !ticketId, run: () => void perform(loadPlan) },
  ]
  if (plan && state.advanced === undefined) {
    items.push({ id: 'units', kind: 'switchRow', label: t('v2.units'), checked: showUnits, run: () => setShowUnits(!showUnits) })
    if (state.canManage) items.push(pick('revision', t('v2.revisionId'), plan.revisionId,
      [{ value: '', label: t('v2.publish') }, ...state.revisions.map(r => ({ value: r.id, label: r.name }))],
      state.loadRevision))
  }
  return items
}

function teamControls(state: WorkflowEditor): AdminItem[] {
  const { t, starter, published, draft, installation, pinned, selected } = state
  const items: AdminItem[] = [
    pick('workflow', t('workflows'), draft.id || starter, [
      ...state.items.map(item => ({ value: item.id, label: item.name
        + (item.revisions.some(r => r.installations.some(i => i.healthIssue)) ? ' ⚠' : '') })),
      ...workflowStarters.map(kind => ({ value: kind, label: state.starterTitle(kind) })),
    ], value => void state.perform(() => state.switchTo(value))),
    textField('name-' + (draft.id || starter), t('workflowName'), draft.name, name => state.setDraft({ ...draft, name }),
      { disabled: !!pinned, detail: published ? 'v' + published.version : t('draft') }),
  ]
  if (!pinned && draft.id) items.push({ id: 'publish', kind: 'button', label: t('v2.publish'), run: state.publishDraft })
  if (!pinned && published) items.push({ id: 'install', kind: 'button', label: t('install'), run: state.install })
  if (published?.installations.length && !pinned) {
    items.push(pick('installation', t('installations'), installation,
      published.installations.map((row, index) => ({ value: row.id,
        label: [selected?.name, 'v' + published.version, t('editorV2.installation', { number: index + 1 }),
          row.revokedAt && t('editorV2.revoked')].filter(Boolean).join(' · ') })), state.chooseInstallation))
  }
  return items
}

function runControls(state: WorkflowEditor, binding: () => void) {
  const { t, pinned, graph, issue, runId, installation } = state
  const items: AdminItem[] = []
  if (issue) items.push({ id: 'issue', kind: 'notice', tone: 'danger',
    label: t(issue === 'destination' ? 'editorV2.destinationHealth' : 'editorV2.authHealth') })
  if (!pinned && graph.nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual')) {
    items.push({ id: 'run', kind: 'button', label: t('run'), run: state.start })
  }
  items.push({ id: 'accept', kind: 'button', label: t('v2.accept'), run: state.accept },
    { id: 'revoke', kind: 'button', danger: true, label: t('v2.revoke'), run: state.revoke })
  if (!pinned) items.push({ id: 'binding', kind: 'button', label: t('v2.bind'), run: binding })
  items.push(textField('run-' + installation, t('v2.runId'), runId, state.chooseRun, { disabled: !!pinned }),
    { id: 'refresh', kind: 'button', label: t('v2.refresh'), disabled: !runId, run: state.refreshRun })
  if (!pinned) return items
  const hint = pinned.status === 'paused' ? pinned.cursor?.incident?.recovery === 'reauthorize'
    ? 'editorV2.authHealth' : 'v2.pausedHint' : pinned.status === 'reconciling'
      ? 'editorV2.recover' : pinned.status === 'failed' ? 'editorV2.retryHint' : undefined
  items.push({ id: 'run-status', kind: 'row', label: t('v2.' + pinned.status), detail: hint ? t(hint) : undefined },
    { id: 'close-run', kind: 'button', label: t('v2.closeRun'), run: state.closeRun })
  for (const [command, statuses] of workflowRunControls) {
    if (statuses.some(status => status === pinned.status)) items.push({
      id: command, kind: 'button', label: t('v2.' + command), danger: command === 'workflow_cancel',
      run: () => void state.control(command),
    })
  }
  for (const [id, result] of Object.entries(pinned.results)) {
    const question = pinned.questions[id]
    if (!question || result.state !== 'waiting' ||
      !['human_approval', 'approval_requested', 'hold'].includes(result.outcome ?? '')) continue
    items.push({ id: 'question-' + id, kind: 'row', label: question })
    for (const outcome of ['approved', 'changes'] as const) {
      if (outcome === 'changes' && result.outcome === 'hold') continue
      items.push({ id: outcome + '-' + id, kind: 'button', label: t('v2.' + outcome),
        run: () => void state.decide(id, outcome) })
    }
  }
  return items
}

function Binding({ frame, state, close }: { frame: AccountFrame; state: WorkflowEditor; close: () => void }) {
  const { t, binding, setBinding } = state
  const { selector, projects, boards, types, patch } = useWorkflowBinding(binding, setBinding)
  const [raw, edit] = useState(false)
  const items: AdminItem[] = [{ id: 'raw', kind: 'switchRow', label: t('advancedJson'), checked: raw, run: () => edit(!raw) }]
  const options = (rows: { id: string; name: string }[], key: string) =>
    [{ value: '', label: t(key) }, ...rows.map(row => ({ value: row.id, label: row.name }))]
  if (raw) items.push(textField('binding', t('v2.bind'), binding, setBinding, { kind: 'area',
    error: !selector ? t('invalidJson') : undefined }))
  else if (selector) {
    items.push(pick('project', t('editorV2.project'), selector.projectId ?? '', options(projects, 'editorV2.project'),
      id => patch({ projectId: id || undefined, boardId: undefined, ticketType: undefined })))
    if (selector.projectId) items.push(pick('board', t('editorV2.board'), selector.boardId ?? '',
      options(boards, 'editorV2.board'), id => patch({ boardId: id || undefined, ticketType: undefined })))
    if (selector.boardId) items.push(pick('type', t('editorV2.workType'), selector.ticketType ?? '',
      options(types, 'editorV2.workType'), id => patch({ ticketType: id || undefined })))
  }
  items.push({ id: 'bind', kind: 'button', primary: true, label: t('v2.bind'), disabled: !selector,
    run: () => { close(); void state.bind() } })
  return <AdminContent {...frame} items={items} />
}

export default function WorkflowV2({ publish }: AdminPublisher) {
  const state = useWorkflowV2()
  const { t, canManage, busy, isTicket, plan, pinned, advanced, setAdvanced, message } = state
  const { t: common } = useTranslation('common')
  const [binding, show] = useState(false)
  const items: AdminItem[] = []
  const frame = { publish, title: t('workflows'), items }
  const section = useAccountSection(frame)
  if (message) items.push({ id: 'message', kind: 'notice', label: message })
  if (busy || canManage === undefined) {
    if (busy || !message) items.push({ id: 'loading', kind: 'loading', label: common('loading') })
    else items.push({ id: 'retry', kind: 'button', label: common('retry'), run: state.initialise })
    return <AdminContent {...frame} />
  }
  if (canManage) items.push({ id: 'view', kind: 'tabs', selected: state.mode, label: t('workflows'),
    choices: (['team', 'ticket'] as const).map(id => ({ id, label: t('v2.' + id), run: () => state.chooseMode(id) })) })
  else items.push({ id: 'read-only', kind: 'notice', label: t('editorV2.readOnly') })
  items.push(...(isTicket ? ticketControls(state) : teamControls(state)))
  if (isTicket && !plan) return <AdminContent {...frame} />
  if (canManage && !pinned) {
    items.push({ id: 'save', kind: 'button', label: t('v2.save'), primary: true, run: () => void state.perform(state.save) },
      { id: 'advanced', kind: 'switchRow', label: t('advancedJson'), checked: advanced !== undefined,
        run: () => setAdvanced(advanced === undefined
          ? JSON.stringify(isTicket ? plan : state.graph, null, 2) : undefined) })
  }
  const tail = !isTicket && state.installation ? runControls(state, () => show(true)) : []
  if (binding && !isTicket && !pinned && state.installation) {
    const close = () => show(false)
    items.push(...tail)
    return <Binding frame={section(t('v2.bind'), close)} state={state} close={close} />
  }
  if (advanced !== undefined && !pinned && canManage) {
    items.push(textField('advanced-json', t('advancedJson'), advanced, setAdvanced, { kind: 'area', limit: 200_000 }), ...tail)
    return <AdminContent {...frame} />
  }
  const key = state.units ? 'units' + plan?.ticketId : isTicket ? plan?.ticketId : pinned?.id || state.draft.id || state.starter
  return <WorkflowDiagram key={key} frame={frame} editor={state} tail={tail} />
}
