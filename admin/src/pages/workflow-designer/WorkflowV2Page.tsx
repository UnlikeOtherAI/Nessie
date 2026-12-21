import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  WorkflowGraphV2Schema, WorkflowTicketPlanSchema, workflowStarter, workflowStarters,
  type WorkflowCommandName, type WorkflowCursor, type WorkflowGraphV2, type WorkflowTicketPlan, type WorkflowStarter,
} from '@nessie/schemas'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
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
const controls = [
  ['workflow_pause', ['pending', 'waiting']],
  ['workflow_resume', ['paused', 'waiting', 'reconciling']],
  ['workflow_retry', ['failed']],
  ['workflow_cancel', ['pending', 'waiting', 'paused', 'failed', 'reconciling']],
] as const
const modes = ['team', 'ticket'] as const
const first = workflowStarters[0]

export function WorkflowV2Page() {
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
  const [mode, setMode] = useTabParam('view', modes, 'team')
  const [ticketId, setTicketId] = useState(params.get('ticket') ?? '')
  const [items, setItems] = useState<Item[]>([])
  const [draft, setDraft] = useState<Definition>(() => starterDraft(first))
  const [starter, setStarter] = useState<WorkflowStarter>(first)
  const [plan, setPlan] = useState<WorkflowTicketPlan>()
  const [showUnits, setShowUnits] = useState(false)
  const [planVersion, setPlanVersion] = useState(0)
  const [preview, setPreview] = useState<Preview>()
  const [advanced, setAdvanced] = useState<string>()
  const [message, setMessage] = useState('')
  const [binding, setBinding] = useState('{}')
  const [installation, setInstallation] = useState('')
  const [execution, setExecution] = useState<Execution>()
  const [runId, setRunId] = useState('')
  const [busy, setBusy] = useState(false)
  const { mutateAsync } = useApiMutation<unknown, Input>({
    mutationFn: (api, { command, args }) => api.post('/api/v1/workflows/v2/' + command, args),
  })
  const call = async <T,>(command: WorkflowCommandName, args: Record<string, unknown> = {}) =>
    await mutateAsync({ command, args }) as T
  const selected = items.find(item => item.id === draft.id)
  const published = selected?.revisions.find(r => r.id === execution?.revisionId) ?? selected?.revisions[0]
  const issue = published?.installations.find(i => i.id === installation)?.healthIssue
  const isTicket = canManage === false || mode === 'ticket'
  const graph = isTicket ? plan?.graph ?? draft.graph : draft.graph
  const perform = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try { await action() } catch (e) { setMessage(e instanceof SyntaxError ? t('invalidJson') :
      e instanceof Error && e.name === 'ZodError' ? t('editorV2.retryHint') : t('editorV2.unavailable')) }
    finally { setBusy(false) }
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
    void perform(async () => {
      const { canManage: manage } = await call<{ canManage: boolean }>('workflow_capabilities_list')
      setCanManage(manage)
      if (manage) await refresh()
      if (ticketId) await loadPlan(manage)
      if (!manage) return
      const requested = params.get('run')
      if (requested) {
        const row = await call<Execution>('workflow_run_get', { runId: requested })
        const revision = await call<{ definitionId: string; version: number; graph: WorkflowGraphV2 }>(
          'workflow_revision_get', { revisionId: row.revisionId })
        const definition = await call<Definition>('workflow_get', { definitionId: revision.definitionId })
        setDraft(definition)
        setInstallation(row.installationId)
        setRunId(row.id)
        setExecution(row)
      }
    })
    // Load only on entering the designer. Further selections are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const switchTo = async (value: string) => {
    if (workflowStarters.includes(value as WorkflowStarter)) {
      const kind = value as WorkflowStarter
      setStarter(kind)
      setDraft(starterDraft(kind))
    } else setDraft(await call<Definition>('workflow_get', { definitionId: value }))
    setInstallation(items.find(item => item.id === value)?.revisions[0]?.installations[0]?.id ?? '')
    setBinding('{}')
    setExecution(undefined)
    setRunId('')
    setAdvanced(undefined)
    setPlan(undefined)
    setPreview(undefined)
  }
  const closeRun = () => {
    setExecution(undefined)
    setInstallation(selected?.revisions[0]?.installations[0]?.id ?? '')
    setRunId('')
    setBinding('{}')
  }
  const save = async () => {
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
      setDraft(draft.id ? await call<Definition>('workflow_update', {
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
  return <div className="workflow-v2 flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('workflows')} />
    {canManage === undefined ? null : !canManage ? <p className="px-3">{t('editorV2.readOnly')}</p> : <TabBar ariaLabel={t('workflows')} items={modes.map(value => ({ value, label: t('v2.' + value) }))}
      value={mode} onChange={value => { setMode(value); setAdvanced(undefined); setMessage('') }} />}
    {canManage !== undefined && <fieldset className="wf-bar" disabled={busy}>
      {!isTicket ? <>
        <select aria-label={t('workflows')} value={draft.id || starter} onChange={e => void perform(() => switchTo(e.target.value))}>
          {items.map(item => <option key={item.id} value={item.id}>{item.name}{item.revisions.some(r => r.installations.some(i => i.healthIssue)) ? ' ⚠' : ''}</option>)}
          {workflowStarters.map(kind => <option key={kind} value={kind}>{starterTitle(kind)}</option>)}
        </select>
        <input disabled={!!pinned} aria-label={t('workflowName')} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-1">{published ? 'v' + published.version : t('draft')}</span>
        {!pinned && draft.id && <button type="button" onClick={() => void perform(async () => {
          await call('workflow_publish', { definitionId: draft.id, expectedVersion: draft.version, idempotencyKey: crypto.randomUUID() })
          setInstallation('')
          await refresh()
        })}>{t('v2.publish')}</button>}
        {!pinned && published && <button type="button" onClick={() => void perform(async () => {
          const saved = await call<{ id: string }>('workflow_install', { revisionId: published.id, idempotencyKey: crypto.randomUUID() })
          await refresh()
          setInstallation(saved.id)
        })}>{t('install')}</button>}
        {published && published.installations.length > 0 && <select disabled={!!pinned} aria-label={t('installations')}
          value={installation} onChange={e => { setInstallation(e.target.value); setRunId(''); setExecution(undefined) }}>
          {published.installations.map((item, index) => <option key={item.id} value={item.id}>
            {selected?.name} · v{published.version} · {t('editorV2.installation', { number: index + 1 })} {item.revokedAt ? t('editorV2.revoked') : ''}
          </option>)}
        </select>}
        {installation && <>
          {!pinned && graph.nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual') &&
            <button type="button" onClick={() => void perform(async () => {
              const run = await call<{ id: string }>('workflow_run', { installationId: installation,
                ticketId: ticketId || undefined, idempotencyKey: crypto.randomUUID() })
              setRunId(run.id)
              setExecution(undefined)
              setMessage(t('v2.pending'))
            })}>{t('run')}</button>}
          <button type="button" onClick={() => void perform(async () => {
            await mutateAsync({ command: 'grants/decision', args: { installationId: installation, accept: true } })
            await refresh()
            setMessage(t('active'))
          })}>{t('v2.accept')}</button>
          <button type="button" onClick={() => void perform(async () => {
            await mutateAsync({ command: 'grants/decision', args: { installationId: installation, accept: false } })
            await refresh()
            setMessage(t('v2.revoke'))
          })}>{t('v2.revoke')}</button>
          {!pinned && <WorkflowBindingPicker value={binding} change={setBinding} />}
          {advanced !== undefined && <input disabled={!!pinned} aria-label={t('v2.bind')} value={binding} onChange={e => setBinding(e.target.value)} />}
          <button type="button" disabled={!!pinned} onClick={() => void perform(async () => {
            await call('workflow_binding_set', { installationId: installation, selector: JSON.parse(binding), idempotencyKey: crypto.randomUUID() })
            setMessage(t('savedWorkflow'))
          })}>{t('v2.bind')}</button>
          <input readOnly={!!pinned} aria-label={t('v2.runId')} placeholder={t('v2.runId')} value={runId}
            onChange={e => { setRunId(e.target.value); setExecution(undefined) }} />
          <button type="button" disabled={!runId} onClick={() => void perform(async () => {
            const row = await call<Execution>('workflow_run_get', { runId })
            if (row.installationId !== installation) throw new Error(t('v2.runId'))
            setExecution(row)
          })}>{t('v2.refresh')}</button>
        </>}
      </> : <>
        <input aria-label={t('v2.ticket')} placeholder={t('v2.ticket')} value={ticketId}
          onChange={e => { setTicketId(e.target.value); setPreview(undefined); setPlan(undefined) }} />
        <button type="button" onClick={() => void perform(loadPlan)}>{t('v2.load')}</button>
        {plan && <button type="button" aria-pressed={showUnits} disabled={advanced !== undefined}
          onClick={() => setShowUnits(!showUnits)}>{t('v2.units')}</button>}
        {canManage && plan && <select value={plan.revisionId} aria-label={t('v2.revisionId')} onChange={e => {
          const revisionId = e.target.value
          if (!revisionId) return
          void perform(async () => {
            const revision = await call<{ graph: WorkflowGraphV2 }>('workflow_revision_get', { revisionId })
            setPlan({ ...plan, revisionId, graph: revision.graph })
          })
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
    </fieldset>}
    {!isTicket && issue && <p role="alert">{t(issue === 'destination' ? 'editorV2.destinationHealth' : 'editorV2.authHealth')}</p>}
    {!isTicket && execution?.installationId === installation && <fieldset className="wf-bar" disabled={busy}>
      <output>{t('v2.' + execution.status)}</output>
      <button type="button" onClick={closeRun}>{t('v2.closeRun')}</button>
      {execution.status === 'paused' && <span>{t(execution.cursor?.incident?.recovery === 'reauthorize' ? 'editorV2.authHealth' : 'v2.pausedHint')}</span>}
      {execution.status === 'reconciling' && <span>{t('editorV2.recover')}</span>}
      {execution.status === 'failed' && <span>{t('editorV2.retryHint')}</span>}
      {controls.map(([command, states]) => states.some(s => s === execution.status) &&
        <button key={command} type="button" onClick={() => void perform(async () => {
          await call(command, {
            runId: execution.id, expectedVersion: execution.version, idempotencyKey: crypto.randomUUID()
          })
          setExecution(await call<Execution>('workflow_run_get', { runId: execution.id }))
        })}>{t('v2.' + command)}</button>)}
      {Object.entries(execution.results).map(([nodeId, result]) => {
        const question = execution.questions[nodeId]
        if (!question || result.state !== 'waiting' ||
          !['human_approval', 'approval_requested', 'hold'].includes(result.outcome ?? '')) return null
        return <div key={nodeId}>
          <strong>{question}</strong>
          {(['approved', 'changes'] as const).filter(option => option === 'approved' || result.outcome !== 'hold').map(outcome => <button key={outcome} type="button"
            onClick={() => void perform(async () => {
              await mutateAsync({ command: 'approvals/decision', args: {
                runId, nodeId, outcome, expectedVersion: execution.version,
              } })
              setExecution(await call<Execution>('workflow_run_get', { runId }))
            })}>{t('v2.' + outcome)}</button>)}
        </div>
      })}
    </fieldset>}
    {message && <p className="max-h-20 overflow-auto px-3 text-sm" role="status">{message}</p>}
    {canManage === undefined || (!canManage && !plan) ? null : advanced !== undefined && !pinned && canManage
      ? <textarea aria-label={t('advancedJson')} className="min-h-0 flex-1 p-4 font-mono" value={advanced}
        onChange={e => setAdvanced(e.target.value)} />
      : units ? <WorkflowDiagramEditor key={'units' + units.plan.ticketId} units={units}
        graph={unitDiagram(units.plan, t('v2.workUnit'))}
        change={next => setPlan(updateUnitDiagram(units.plan, next))} disabled={!canManage || busy} />
      : <WorkflowDiagramEditor key={mode + (isTicket ? plan?.ticketId ?? '' : draft.id || starter)}
        graph={pinned?.graph ?? graph} change={setGraph} context={preview}
        revisions={items.flatMap(item => item.revisions.map(r => ({ id: r.id, name: `${item.name} · v${r.version}` })))}
        disabled={!canManage || !!pinned || busy || isTicket && !plan} />}
  </div>
}
