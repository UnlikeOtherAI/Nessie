import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkflowT3OrganizeFields } from './WorkflowT3OrganizeFields'
import {
  workflowTriggerKinds, workflowProjectionFields, workflowSourceLimit, measureWorkflowSource,
  type WorkflowGraphV2, type WorkflowNodeV2, type WorkflowTriggerV2,
} from '@nessie/schemas'
import { newTrigger } from '../../../lib/workflow-designer/graph-v2'
import { buildClassifierPreset } from '../../../lib/workflow-designer/classifier'
import { Icon } from '../../primitives/icons'
import { WorkflowClassifierFields } from './WorkflowClassifierFields'
import { WorkflowAgentPicker, WorkflowBoardPicker, WorkflowRevisionPicker, WorkflowUserPicker } from './WorkflowEntityPicker'
import { WorkflowRolePlan } from './WorkflowRolePlan'

export function WorkflowV2Inspector({ node, graph, change, connect, context, revisions, remove }: {
  node: WorkflowNodeV2
  graph: WorkflowGraphV2
  change: (node: WorkflowNodeV2) => void
  connect: (from: string, to: string, state: 'completed' | 'merged' | 'approved' | 'deployed') => void
  context?: Record<string, Record<string, unknown>>
  revisions?: { id: string; name: string }[]
  remove: () => void
}) {
  const { t } = useTranslation('workflows')
  const [required, setRequired] = useState<'completed' | 'merged' | 'approved' | 'deployed'>('completed')
  const addCondition = useRef<HTMLButtonElement>(null)
  const patch = (values: Record<string, unknown>) => change({ ...node, ...values } as WorkflowNodeV2)
  const field = (key: string, value: string | undefined, title: string) =>
    <label>{title}<input value={value ?? ''} onChange={e => patch({ [key]: e.target.value || undefined })} /></label>
  const source = node.type === 'classify' ? node.source : []
  const selected = source.map(path => {
    const [root, key] = path.split('.')
    return [path, context?.[root!]?.[key!]] as const
  })
  const measured = selected.every(([, value]) => value !== undefined)
    ? measureWorkflowSource(Object.fromEntries(selected)) : null
  const insert = (path: string) => {
    if (node.type === 'classify') return patch({ source: [...new Set([...source, path])] })
    const key = 'prompt' in node ? 'prompt' : 'message' in node ? 'message' : 'detail' in node ? 'detail' : 'waitUntil'
    const old = (node as Record<string, unknown>)[key] ?? ''
    patch({ [key]: String(old) + (key === 'waitUntil' ? path : '{{' + path + '}}') })
  }
  const columns = context?.ticket?.columns as { id: string; name: string }[] | undefined
  return <>
    {field('title', node.title, t('stepName'))}
    {node.type === 'trigger' && <>
      <select aria-label={t('trigger')} value={node.trigger.kind} onChange={e =>
        patch({ trigger: newTrigger(e.target.value as WorkflowTriggerV2['kind']) })}>
        {workflowTriggerKinds.map(kind => <option key={kind} value={kind}>{t('v2.' + kind)}</option>)}
      </select>
      {(node.trigger.kind === 'ticket_assigned' ? ['agentId', 'userId', 'role']
        : node.trigger.kind === 'board_column_entered' ? ['columnId'] : node.trigger.kind === 'schedule' ? ['cron']
          : node.trigger.kind === 'error_alert' ? ['provider'] : []).map(key => {
        const value = String((node.trigger as Record<string, unknown>)[key] ?? '')
        const update = (id: string) => patch({ trigger: { ...node.trigger, [key]: id || undefined } })
        if (key === 'agentId') return <WorkflowAgentPicker key={key} value={value} change={update} />
        if (key === 'userId') return <WorkflowUserPicker key={key} value={value} change={update} />
        if (key === 'columnId') return <WorkflowBoardPicker key={key} column columns={columns} value={value} change={update} />
        return <label key={key}>{t('v2.' + key)}<input value={value} onChange={e => update(e.target.value)} /></label>
      })}
      {node.trigger.kind === 'pr_event' && <select value={node.trigger.action} aria-label={t('v2.pr_event')}
        onChange={e => patch({ trigger: { ...node.trigger, action: e.target.value } })}>
        {['opened', 'synchronized', 'checks_completed', 'review_requested'].map(action => <option key={action} value={action}>{t('v2.' + action)}</option>)}
      </select>}
    </>}
    {node.type === 'gate' && <>
      {node.cases.map((entry, i) => <div className="flex items-end gap-1" key={i}>
        {(['match', 'outcome'] as const).map(key => <input key={key}
          aria-label={t(key === 'match' ? 'editorV2.condition' : 'editorV2.conditionOutcome', { number: i + 1 })}
          placeholder={t('v2.' + key)}
          value={entry[key]} onChange={e => patch({ cases: node.cases.map((c, j) =>
            j === i ? { ...c, [key]: e.target.value } : c) })} />)}
        <button type="button" className="inline-flex w-11 shrink-0 items-center justify-center"
          aria-label={t('editorV2.removeCondition', { number: i + 1 })}
          onClick={() => {
            // Focus must not follow an index-keyed button onto the next removal.
            addCondition.current?.focus()
            patch({ cases: node.cases.filter((_, j) => i !== j) })
          }}>
          <Icon name="trash" size="sm" />
        </button>
      </div>)}
      <button ref={addCondition} type="button"
        onClick={() => patch({ cases: [...node.cases, { match: '', outcome: '' }] })}>+ {t('editorV2.jmes')}</button>
      {field('defaultOutcome', node.defaultOutcome, t('v2.defaultOutcome'))}
    </>}
    {node.type === 'classify' && <>
      <label><input type="checkbox" checked={'optionsFrom' in node.config} onChange={e => patch({ config: {
        ...(e.target.checked ? { kind: 'choice', optionsFrom: 'board.columns', minimumConfidence: 75 }
          : buildClassifierPreset('choice')), instructions: node.config.instructions,
      } })} /> {t('v2.columns')}</label>
      {'optionsFrom' in node.config ? <>
        <label>{t('classify.question')}<textarea value={node.config.instructions}
          onChange={e => patch({ config: { ...node.config, instructions: e.target.value } })} /></label>
        <label>{t('classify.minimumConfidence')}<input type="number" min={1} max={100} value={node.config.minimumConfidence}
          onChange={e => patch({ config: { ...node.config, minimumConfidence: Number(e.target.value) } })} /></label>
        <p>{[...columns?.map(c => c.name) ?? [], t('v2.unsure')].join(' · ')}</p>
      </> : <WorkflowClassifierFields projected config={node.config} onConfigPatch={values =>
        patch({ config: { ...node.config, ...values, source: undefined } })} />}
      {source.map(path => <button key={path} type="button" onClick={() =>
        patch({ source: source.filter(key => key !== path) })}>{path} ×</button>)}
      <meter min={0} max={workflowSourceLimit} value={measured ?? 0} />
      <output>{measured ?? '—'} / {workflowSourceLimit} B</output>
    </>}
    {node.type === 'board_action' && <>
      <select value={node.action} aria-label={t('v2.board_action')} onChange={e => patch({ action: e.target.value })}>
        <option value="move_to_column">{t('v2.move')}</option><option value="create_ticket">{t('v2.create')}</option>
      </select>
      {node.action === 'move_to_column' && <>
        <label><input type="checkbox" checked={node.overruleUncheckedEvals ?? false} onChange={e =>
          patch({ overruleUncheckedEvals: e.target.checked })} /> {t('v2.override')}</label>
        {node.overruleUncheckedEvals && field('overruleReason', node.overruleReason, t('v2.reason'))}
      </>}
      {node.action === 'move_to_column' ? <select value={node.fromStepId ?? ''} aria-label={t('input')}
        onChange={e => patch({ fromStepId: e.target.value })}><option value="">{t('input')}</option>
        {graph.nodes.filter(n => n.type === 'classify' && 'optionsFrom' in n.config).map(n =>
          <option key={n.id} value={n.id}>{n.title}</option>)}</select> : <>
        <WorkflowBoardPicker value={node.boardId} change={boardId => patch({ boardId: boardId || undefined })} />{field('titleTemplate', node.titleTemplate, t('v2.titleTemplate'))}
        {field('detail', node.detail, t('v2.detail'))}
        <WorkflowAgentPicker value={node.assigneeAgentId}
          change={assigneeAgentId => patch({ assigneeAgentId: assigneeAgentId || undefined })} />
      </>}
    </>}
    {node.type === 't3_session' && <select aria-label={t('v2.t3_session')} value={node.access}
      onChange={e => patch({ access: e.target.value })}><option value="read_only">{t('v2.read_only')}</option><option value="writer">{t('v2.writer')}</option></select>}
    {'prompt' in node && <label>{t('input')}<textarea value={node.prompt} onChange={e => patch({ prompt: e.target.value })} /></label>}
    {'message' in node && field('message', node.message, t('v2.notify'))}
    {node.type === 'human_approval' && field('question', node.question, t('classify.question'))}
    {node.type === 'agent' && <WorkflowAgentPicker value={node.agentId} change={agentId => patch({ agentId: agentId || undefined })} />}
    {node.type === 'tool' && <select value={node.tool} aria-label={t('tool')}
      onChange={e => patch({ tool: e.target.value, args: {} })}>
      {([
        ['web_search', 'v2.tool_web_search'],
        ['web_fetch', 'v2.tool_web_fetch'],
        ['dev_thread_publish', 'v2.tool_dev_thread_publish'],
        ['dev_thread_organize', 'v2.tool_dev_thread_organize'],
        ['dev_thread_group', 'v2.tool_dev_thread_group'],
      ] as const).map(([tool, label]) => <option key={tool} value={tool}>{t(label)}</option>)}
    </select>}
    {node.type === 'tool' && ['dev_thread_organize', 'dev_thread_group'].includes(node.tool) ?
      <WorkflowT3OrganizeFields tool={node.tool} args={node.args} onChange={args => patch({ args })} /> : null}
    {node.type === 'hold' && field('reason', node.reason, t('v2.hold'))}
    {node.type === 'subworkflow' && <WorkflowRevisionPicker revisions={revisions} value={node.revisionId} change={revisionId => patch({ revisionId })} />}
    <select aria-label={t('v2.insert')} value="" onChange={e => insert(e.target.value)}>
      <option value="">{t('v2.insert')}</option>
      {workflowProjectionFields.map(path => <option key={path} value={path}>{'{{' + path + '}}'}</option>)}
    </select>
    {'prompt' in node && <WorkflowRolePlan plan={node.modelPlan} onChange={modelPlan => patch({ modelPlan })}
      upstream={graph.nodes.filter(n => 'prompt' in n && n.id !== node.id)} />}
    {node.type !== 'trigger' && <fieldset>
      <legend>{t('v2.waits')}</legend>
      <select aria-label={t('v2.requiredState')} value={required} onChange={e => setRequired(e.target.value as typeof required)}>
        {['completed', 'approved', 'merged', 'deployed'].map(value => <option key={value} value={value}>{t(`v2.state_${value}`)}</option>)}
      </select>
      <select aria-label={t('v2.waits')} value="" onChange={e => connect(e.target.value, node.id, required)}>
        <option value="">{t('v2.waits')}</option>
        {graph.nodes.filter(n => n.id !== node.id).map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
      </select>
      <select aria-label={t('v2.joinMode')} value={node.joinMode ?? 'all_active'} onChange={e => patch({ joinMode: e.target.value })}>
        {['all_active', 'all', 'any', 'quorum', 'settled'].map(v => <option key={v} value={v}>{t('v2.' + v)}</option>)}
      </select>
      {node.joinMode === 'quorum' && <input type="number" min={1} aria-label={t('v2.quorum')} value={node.quorum ?? ''}
        onChange={e => patch({ quorum: Number(e.target.value) })} />}
      {field('when', node.when, t('v2.when'))}{field('waitUntil', node.waitUntil, t('v2.waitUntil'))}{field('assert', node.assert, t('v2.assert'))}
    </fieldset>}
    <button type="button" onClick={remove}>{t('removeStep')}</button>
  </>
}
