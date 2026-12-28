import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  WorkflowGraphV2Schema, WorkflowTicketPlanSchema, workflowStarter, workflowStarters,
  type WorkflowCommandName, type WorkflowCursor, type WorkflowGraphV2, type WorkflowTicketPlan, type WorkflowStarter,
} from '@nessie/schemas'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { QueryState } from '../../components/shared/QueryState'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useApiMutation } from '../../facades/shared/api-hooks'
import { unitDiagram, updateUnitDiagram } from '../../components/features/workflow-designer/WorkflowUnitInspector'
import { WorkflowBindingPicker } from '../../components/features/workflow-designer/WorkflowEntityPicker'
import { WorkflowDiagramEditor } from './WorkflowDiagramEditor'
import './workflow-v2.css'

type Definition = { id: string; name: string; version: number; graph: WorkflowGraphV2 }
type Item = Omit<Definition, 'graph'> & { revisions: { id: string; version: number; installations: { id: string; revokedAt: string | null; healthIssue?: string | null }[] }[] }
type Preview = Record<string, Record<string, unknown>>
type Execution = { revisionId: string; id: string; version: number; status: string; cursor?: WorkflowCursor; installationId: string; graph: WorkflowGraphV2; results: WorkflowCursor['results']; questions: Record<string, string> }
type Input = { command: WorkflowCommandName | 'grants/decision' | 'approvals/decision'; args: Record<string, unknown> }
export const workflowRunControls = [
  ['workflow_pause', ['pending', 'waiting']],
  ['workflow_resume', ['paused', 'waiting', 'reconciling']],
  ['workflow_retry', ['failed']],
  ['workflow_cancel', ['pending', 'waiting', 'paused', 'failed', 'reconciling']],
] as const
const modes = ['team', 'ticket'] as const
const first = workflowStarters[0]

export function useWorkflowV2() {
  const { t } = useTranslation('workflows')
  const starterTitle = (kind: WorkflowStarter) => t('editorV2.' +
    ['factory', 'bugfix', 'mobile', 'security', 'crash', 'blank'][workflowStarters.indexOf(kind)])
  const starterDraft = (kind: WorkflowStarter) => {
    const graph = workflowStarter(kind)
    for (const node of graph.nodes) {
      const title = node.type !== 'trigger' ? node.id : node.trigger.kind === 'ticket_assigned'
        ? 'assigned' : node.trigger.kind === 'error_alert' ? 'alert' : 'start'
      node.title = t('editorV2.' + title)
      if (node.type === 't3_session' && node.modelPlan) node.modelPlan.scenarios[0]!.name = t('editorV2.scenario')
      if (node.type === 'human_approval') node.question = t('editorV2.question')
      if (node.type === 'hold') node.reason = t('editorV2.reason')
    }
    for (const monitor of graph.monitors) monitor.title = t('editorV2.delivery')
    return { name: starterTitle(kind), id: '', version: 0, graph }
  }
  const [canManage, setCanManage] = useState<boolean>()
  const [params] = useSearchParams()
  const [mode, setMode, , updateSearch] = useTabParam('view', modes, 'team')
  const [ticketId, setTicketId] = useState(params.get('ticket') ?? '')
  const [items, setItems] = useState<Item[]>([])
  const [draft, displayDraft] = useState<Definition>(() => starterDraft(first))
  const [savedDraft, setSavedDraft] = useState<Definition>()
  const [lastPublication, setLastPublication] = useState<Pick<Definition, 'id' | 'version'>>()
  const [starter, setStarter] = useState<WorkflowStarter>(first)
  const [plan, setPlan] = useState<WorkflowTicketPlan>()
  const [showUnits, setShowUnits] = useState(false)
  const [planVersion, setPlanVersion] = useState(0)
  const [preview, setPreview] = useState<Preview>()
  const [advanced, displayAdvanced] = useState<string>()
  const [message, setMessage] = useState('')
  const setDraft = (next: Definition) => { displayDraft(next); setMessage('') }
  const setAdvanced = (next: string | undefined) => { displayAdvanced(next); setMessage('') }
  const loadDefinition = (next: Definition) => {
    setSavedDraft(next.id ? next : undefined)
    setDraft(next)
  }
  const [binding, setBinding] = useState('{}')
  const [installation, setInstallation] = useState('')
  const [execution, setExecution] = useState<Execution>()
  const [runId, setRunId] = useState('')
  const [busy, setBusy] = useState(false)
  const content = useTeamContentContext()
  const active = useRef(false)
  const { mutateAsync } = useApiMutation<unknown, Input>({
    mutationFn: (api, { command, args }) => runInAdmittedTeamContent(content,
      () => api.post('/api/v1/workflows/v2/' + command, args)),
  })
  const call = async <T,>(command: WorkflowCommandName, args: Record<string, unknown> = {}) =>
    await mutateAsync({ command, args }) as T
  const selected = items.find(item => item.id === draft.id)
  const published = selected?.revisions.find(r => r.id === execution?.revisionId) ?? selected?.revisions[0]
  const issue = published?.installations.find(i => i.id === installation)?.healthIssue
  const isTicket = canManage === false || mode === 'ticket'
  const graph = isTicket ? plan?.graph ?? draft.graph : draft.graph
  const perform = async (action: () => Promise<void>) => {
    if (active.current) return
    active.current = true
    setBusy(true)
    setMessage('')
    try { await action() } catch (e) { setMessage(e instanceof SyntaxError ? t('invalidJson') :
      e instanceof Error && e.name === 'ZodError' ? t('editorV2.retryHint') : t('editorV2.unavailable')) }
    finally { active.current = false; setBusy(false) }
  }
  const refresh = async () => setItems(await call<Item[]>('workflow_list', { version: 2 }))
  const loadPlan = async (manage = canManage) => {
    const live = manage ? await call<Preview>('workflow_context_preview', { ticketId }) : undefined
    const saved = await call<{ plan: WorkflowTicketPlan | null; version: number }>('workflow_plan_get', { ticketId })
    setPreview(live)
    setPlanVersion(saved.version)
    if (!manage && !saved.plan) setMessage(t('editorV2.noPlan'))
    setPlan(saved.plan ?? (manage ? { ticketId, revisionId: published?.id ?? '', graph: draft.graph, dependencies: [], workUnits: [] } : undefined))
  }
  const init = useRef(false)
  useEffect(() => {
    if (init.current) return
    init.current = true
    void initialise()
    // Load only on entering the designer. Further selections are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const initialise = () => perform(async () => {
    const { canManage: manage } = await call<{ canManage: boolean }>('workflow_capabilities_list')
    if (manage) await refresh()
    if (ticketId) await loadPlan(manage)
    const requested = params.get('run')
    if (manage && requested) {
      const row = await call<Execution>('workflow_run_get', { runId: requested })
      const revision = await call<{ definitionId: string }>('workflow_revision_get', { revisionId: row.revisionId })
      const definition = await call<Definition>('workflow_get', { definitionId: revision.definitionId })
      loadDefinition(definition)
      setInstallation(row.installationId)
      setRunId(row.id)
      setExecution(row)
    }
    // A failed deep link must never leave the initial starter open for editing.
    setCanManage(manage)
  })
  const clearRun = () => {
    setExecution(undefined)
    setRunId('')
    setBinding('{}')
    if (params.has('run')) updateSearch(search => search.delete('run'))
  }
  const switchTo = async (value: string) => {
    if (workflowStarters.includes(value as WorkflowStarter)) {
      const kind = value as WorkflowStarter
      setStarter(kind)
      loadDefinition(starterDraft(kind))
    } else loadDefinition(await call<Definition>('workflow_get', { definitionId: value }))
    setInstallation(items.find(item => item.id === value)?.revisions[0]?.installations[0]?.id ?? '')
    clearRun()
    setAdvanced(undefined)
    setPlan(undefined)
    setPreview(undefined)
  }
  const closeRun = () => {
    setInstallation(selected?.revisions[0]?.installations[0]?.id ?? '')
    clearRun()
  }
  const save = async () => {
    if (!canManage || pinned) return
    const idempotencyKey = crypto.randomUUID()
    if (isTicket) {
      if (!plan) throw new Error(t('v2.ticket'))
      const next = WorkflowTicketPlanSchema.parse(advanced === undefined ? plan : JSON.parse(advanced))
      if (next.ticketId !== ticketId) throw new Error(t('v2.ticket'))
      const saved = await call<{ version: number }>('workflow_plan_update', {
        plan: next, expectedVersion: planVersion, idempotencyKey,
      })
      setPlanVersion(saved.version)
      setPlan(next)
    } else {
      const next = WorkflowGraphV2Schema.parse(advanced === undefined ? graph : JSON.parse(advanced))
      const args = { name: draft.name, graph: next, idempotencyKey }
      loadDefinition(draft.id ? await call<Definition>('workflow_update', {
        ...args, definitionId: draft.id, expectedVersion: draft.version,
      }) : await call<Definition>('workflow_create', args))
      await refresh()
    }
    setAdvanced(undefined)
    setMessage(t('savedWorkflow'))
  }
  const setGraph = (next: WorkflowGraphV2) => {
    if (isTicket && plan) setPlan({ ...plan, graph: next })
    else setDraft({ ...draft, graph: next })
  }
  const units = isTicket && showUnits && plan ? { plan, change: setPlan } : undefined
  const pinned = !isTicket && execution?.installationId === installation ? execution : undefined
  // Publish sends only the definition ID and version. Its graph must still
  // match what the author sees, including edits in the JSON editor.
  const needsSave = !isTicket && !pinned && !!draft.id && (
    !savedDraft || savedDraft.id !== draft.id || savedDraft.version !== draft.version || savedDraft.name !== draft.name
    || (savedDraft.graph !== draft.graph && JSON.stringify(savedDraft.graph) !== JSON.stringify(draft.graph))
    || (advanced !== undefined && advanced !== JSON.stringify(draft.graph, null, 2))
  )
  const canPublish = canManage === true && !isTicket && !pinned && !!draft.id && !needsSave
    && !selected?.revisions.some(revision => revision.version === draft.version)
    && !(lastPublication?.id === draft.id && lastPublication.version === draft.version)
  const publishDraft = () => perform(async () => {
    if (!canPublish) return
    await call('workflow_publish', { definitionId: draft.id, expectedVersion: draft.version, idempotencyKey: crypto.randomUUID() })
    // Remember the receipt even when the following list refresh fails.
    setLastPublication({ id: draft.id, version: draft.version })
    setInstallation('')
    await refresh()
  })
  const install = () => perform(async () => {
    if (!canManage || !published || pinned) return
    const saved = await call<{ id: string }>('workflow_install', { revisionId: published.id, idempotencyKey: crypto.randomUUID() })
    await refresh()
    setInstallation(saved.id)
  })
  const start = () => perform(async () => {
    if (!canManage || !installation || pinned) return
    const run = await call<{ id: string }>('workflow_run', { installationId: installation,
      ticketId: ticketId || undefined, idempotencyKey: crypto.randomUUID() })
    setRunId(run.id)
    setExecution(undefined)
    setMessage(t('v2.pending'))
  })
  const accept = () => perform(async () => {
    if (!canManage || !installation) return
    await mutateAsync({ command: 'grants/decision', args: { installationId: installation, accept: true } })
    await refresh()
    setMessage(t('active'))
  })
  const revoke = () => perform(async () => {
    if (!canManage || !installation) return
    await mutateAsync({ command: 'grants/decision', args: { installationId: installation, accept: false } })
    await refresh()
    setMessage(t('v2.revoke'))
  })
  const bind = () => perform(async () => {
    if (!canManage || !installation || pinned) return
    await call('workflow_binding_set', { installationId: installation, selector: JSON.parse(binding), idempotencyKey: crypto.randomUUID() })
    setMessage(t('savedWorkflow'))
  })
  const refreshRun = () => perform(async () => {
    if (!canManage || !installation || !runId) return
    const row = await call<Execution>('workflow_run_get', { runId })
    if (row.installationId !== installation) throw new Error(t('v2.runId'))
    setExecution(row)
  })
  const loadRevision = (revisionId: string) => perform(async () => {
    if (!canManage || !plan || !revisionId) return
    const revision = await call<{ graph: WorkflowGraphV2 }>('workflow_revision_get', { revisionId })
    setPlan({ ...plan, revisionId, graph: revision.graph })
    setAdvanced(undefined)
  })
  const control = (command: typeof workflowRunControls[number][0]) => perform(async () => {
    if (!canManage || !execution || !pinned) return
    const receipt = await call<Pick<Execution, 'status' | 'version'>>(command, {
      runId: execution.id, expectedVersion: execution.version, idempotencyKey: crypto.randomUUID()
    })
    // Keep the accepted transition even if refreshing the step results fails.
    setExecution({ ...execution, status: receipt.status, version: receipt.version })
    setExecution(await call<Execution>('workflow_run_get', { runId: execution.id }))
  })
  const decide = (nodeId: string, outcome: 'approved' | 'changes') => perform(async () => {
    if (!canManage || pinned?.status !== 'waiting') return
    await mutateAsync({ command: 'approvals/decision', args: {
      runId, nodeId, outcome, expectedVersion: pinned.version,
    } })
    setExecution(await call<Execution>('workflow_run_get', { runId }))
  })
  const chooseTicket = (value: string) => {
    setTicketId(value)
    setPreview(undefined)
    setPlan(undefined)
    setAdvanced(undefined)
  }
  const chooseInstallation = (value: string) => {
    setInstallation(value)
    setBinding('{}')
    setRunId('')
    setExecution(undefined)
  }
  const chooseMode = (value: typeof mode) => {
    setMode(value)
    setAdvanced(undefined)
    setMessage('')
  }
  const chooseRun = (value: string) => { setRunId(value); setExecution(undefined) }
  const revisions = items.flatMap(item => item.revisions.map(r => ({ id: r.id, name: item.name + ' · v' + r.version })))
  const changeDiagram = (next: WorkflowGraphV2) => {
    if (!canManage || busy || pinned || isTicket && !plan) return
    if (units) setPlan(updateUnitDiagram(units.plan, next))
    else setGraph(next)
  }
  const diagram = units ? unitDiagram(units.plan, t('v2.workUnit')) : pinned?.graph ?? graph
  const diagramDisabled = !canManage || !!pinned || busy || isTicket && !plan
  const status = message || (!busy && needsSave ? t('editorV2.saveBeforePublish') : '')
  return { t, canManage, canPublish, mode, chooseMode, isTicket, busy, draft, setDraft,
    starter, starterTitle, perform, switchTo,
    items, pinned, published, installation, selected, chooseInstallation, graph, binding, setBinding,
    advanced, setAdvanced, runId, chooseRun, ticketId, chooseTicket, loadPlan, showUnits, setShowUnits, plan,
    save, issue, execution, closeRun, message: status, units, preview, revisions,
    changeDiagram, diagram, diagramDisabled,
    publishDraft, install, start, accept, revoke, bind, refreshRun, loadRevision, control, decide, initialise }
}

export function WorkflowV2Page() {
  const { t, canManage, canPublish, mode, chooseMode, isTicket, busy, draft, setDraft,
    starter, starterTitle, perform, switchTo,
    items, pinned, published, installation, selected, chooseInstallation, graph, binding, setBinding,
    advanced, setAdvanced, runId, chooseRun, ticketId, chooseTicket, loadPlan, showUnits, setShowUnits, plan,
    save, issue, execution, closeRun, message, units, preview, revisions, changeDiagram, diagram, diagramDisabled,
    publishDraft, install, start, accept, revoke, bind, refreshRun, loadRevision, control, decide, initialise,
  } = useWorkflowV2()
  if (canManage === undefined) {
    return <div className="workflow-v2 flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('workflows')} />
      <QueryState errorLabel={message} loadingLabel={t('loadingWorkflow')}
        query={{ isLoading: busy || !message, isError: !!message, refetch: initialise }}>
        {() => null}
      </QueryState>
    </div>
  }
  return <div className="workflow-v2 flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('workflows')} />
    {!canManage ? <p className="px-3">{t('editorV2.readOnly')}</p> : <TabBar ariaLabel={t('workflows')} items={modes.map(value => ({ value, label: t('v2.' + value) }))}
      value={mode} onChange={value => { chooseMode(value) }} />}
    <fieldset className="wf-bar" disabled={busy}>
      {!isTicket ? <>
        <select aria-label={t('workflows')} value={draft.id || starter} onChange={e => void perform(() => switchTo(e.target.value))}>
          {items.map(item => <option key={item.id} value={item.id}>{item.name}{item.revisions.some(r => r.installations.some(i => i.healthIssue)) ? ' ⚠' : ''}</option>)}
          {workflowStarters.map(kind => <option key={kind} value={kind}>{starterTitle(kind)}</option>)}
        </select>
        <input disabled={!!pinned} aria-label={t('workflowName')} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-1">{published ? 'v' + published.version : t('draft')}</span>
        {!pinned && draft.id && <button type="button" disabled={!canPublish}
          onClick={() => void publishDraft()}>{t('v2.publish')}</button>}
        {!pinned && published && <button type="button" onClick={() => void install()}>{t('install')}</button>}
        {published && published.installations.length > 0 && <select disabled={!!pinned} aria-label={t('installations')}
          value={installation} onChange={e => { chooseInstallation(e.target.value) }}>
          {published.installations.map((item, index) => <option key={item.id} value={item.id}>
            {selected?.name} · v{published.version} · {t('editorV2.installation', { number: index + 1 })} {item.revokedAt ? t('editorV2.revoked') : ''}
          </option>)}
        </select>}
        {installation && <>
          {!pinned && graph.nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual') &&
            <button type="button" onClick={() => void start()}>{t('run')}</button>}
          <button type="button" onClick={() => void accept()}>{t('v2.accept')}</button>
          <button type="button" onClick={() => void revoke()}>{t('v2.revoke')}</button>
          {!pinned && <WorkflowBindingPicker value={binding} change={setBinding} />}
          {advanced !== undefined && <input disabled={!!pinned} aria-label={t('v2.bind')} value={binding} onChange={e => setBinding(e.target.value)} />}
          <button type="button" disabled={!!pinned} onClick={() => void bind()}>{t('v2.bind')}</button>
          <input readOnly={!!pinned} aria-label={t('v2.runId')} placeholder={t('v2.runId')} value={runId}
            onChange={e => { chooseRun(e.target.value) }} />
          <button type="button" disabled={!runId} onClick={() => void refreshRun()}>{t('v2.refresh')}</button>
        </>}
      </> : <>
        <input aria-label={t('v2.ticket')} placeholder={t('v2.ticket')} value={ticketId}
          onChange={e => { chooseTicket(e.target.value) }} />
        <button type="button" onClick={() => void perform(loadPlan)}>{t('v2.load')}</button>
        {plan && <button type="button" aria-pressed={showUnits} disabled={advanced !== undefined}
          onClick={() => setShowUnits(!showUnits)}>{t('v2.units')}</button>}
        {canManage && plan && <select value={plan.revisionId} aria-label={t('v2.revisionId')} onChange={e => {
          const revisionId = e.target.value
          if (!revisionId) return
          void loadRevision(revisionId)
        }}>
          <option value="">{t('v2.publish')}</option>
          {items.flatMap(item => item.revisions.map(r =>
            <option key={r.id} value={r.id}>{item.name} · v{r.version}</option>))}
        </select>}
      </>}
      {canManage && <><button type="button" disabled={!!pinned} onClick={() => setAdvanced(advanced === undefined
        ? JSON.stringify(isTicket ? plan : graph, null, 2) : undefined)}>{advanced === undefined ? t('advancedJson') : t('cancel')}</button>
      <button type="button" className="admin-button-primary" disabled={!!pinned || isTicket && !plan}
        onClick={() => void perform(save)}>{t('v2.save')}</button></>}
    </fieldset>
    {!isTicket && issue && <p role="alert">{t(issue === 'destination' ? 'editorV2.destinationHealth' : 'editorV2.authHealth')}</p>}
    {!isTicket && execution?.installationId === installation && <fieldset className="wf-bar" disabled={busy}>
      <output>{t('v2.' + execution.status)}</output>
      <button type="button" onClick={closeRun}>{t('v2.closeRun')}</button>
      {execution.status === 'paused' && <span>{t(execution.cursor?.incident?.recovery === 'reauthorize' ? 'editorV2.authHealth' : 'v2.pausedHint')}</span>}
      {execution.status === 'reconciling' && <span>{t('editorV2.recover')}</span>}
      {execution.status === 'failed' && <span>{t('editorV2.retryHint')}</span>}
      {workflowRunControls.map(([command, states]) => states.some(s => s === execution.status) &&
        <button key={command} type="button" onClick={() => void control(command)}>{t('v2.' + command)}</button>)}
      {execution.status === 'waiting' && Object.entries(execution.results).map(([nodeId, result]) => {
        const question = execution.questions[nodeId]
        if (!question || result.state !== 'waiting' ||
          !['human_approval', 'approval_requested', 'hold'].includes(result.outcome ?? '')) return null
        return <div key={nodeId}>
          <strong>{question}</strong>
          {(['approved', 'changes'] as const).filter(option => option === 'approved' || result.outcome !== 'hold').map(outcome => <button key={outcome} type="button"
            onClick={() => void decide(nodeId, outcome)}>{t('v2.' + outcome)}</button>)}
        </div>
      })}
    </fieldset>}
    {message && <p className="max-h-20 overflow-auto px-3 text-sm" role="status">{message}</p>}
    {!canManage && !plan ? null : advanced !== undefined && !pinned && canManage
      ? <textarea aria-label={t('advancedJson')} className="min-h-0 flex-1 p-4 font-mono" value={advanced} disabled={busy}
        onChange={e => setAdvanced(e.target.value)} />
      : units ? <WorkflowDiagramEditor key={'units' + units.plan.ticketId} units={units}
        graph={diagram}
        change={changeDiagram} disabled={diagramDisabled} />
      : <WorkflowDiagramEditor key={mode + (isTicket ? plan?.ticketId ?? '' : draft.id || starter)}
        graph={diagram} change={changeDiagram} context={preview}
        revisions={revisions}
        disabled={diagramDisabled} />}
  </div>
}
