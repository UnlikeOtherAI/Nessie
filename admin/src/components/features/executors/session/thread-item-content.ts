import type { TFunction } from 'i18next'
import type { T3TurnItem } from '../../../../facades/executors/t3-session/original-types'

export const hasDeferredBody = (item: T3TurnItem): boolean =>
  ('textOmitted' in item && item.textOmitted === true)
  || ('outputOmitted' in item && item.outputOmitted === true)
  || ('promptOmitted' in item && item.promptOmitted === true)
  || ('resultOmitted' in item && item.resultOmitted === true)

type Content = { kind: 'output' | 'markdown' | 'text' | 'error'; text: string }
  | { kind: 'steps'; rows: { id: string; label: string; status: string }[] }

/** Both readers select display fields here. Request payloads and original connection data stay with the host. */
export function threadItemContent(item: T3TurnItem, t: TFunction<'dev'>): Content[] {
  const markdown = (text: string): Content => ({ kind: 'markdown', text })
  const line = (text: string): Content => ({ kind: 'text', text })
  const output = (text: string): Content => ({ kind: 'output', text })
  switch (item.type) {
    case 'user_message': case 'assistant_message': case 'reasoning': return [markdown(item.text)]
    case 'proposed_plan': return [markdown(item.markdown)]
    case 'todo_list': return [{ kind: 'steps', rows: item.steps.map(step => ({
      id: step.id, label: step.text, status: t(`detail.step.${step.status}`),
    })) }]
    case 'command_execution': return [output(item.input), ...item.output !== undefined ? [output(item.output)] : []]
    case 'file_change': return [line(item.fileName), ...item.diffStr !== undefined ? [output(item.diffStr)] : []]
    case 'system_notice': case 'run_interrupt_request': case 'run_interrupt_result': return [markdown(item.message)]
    case 'error': return [{ kind: 'error', text: item.failure.message }]
    case 'compaction': case 'handoff': return item.summary ? [markdown(item.summary)] : []
    case 'subagent': return [markdown(item.prompt), ...item.progress ? [markdown(item.progress)] : [],
      ...item.result ? [markdown(item.result)] : []]
    case 'approval_request': return [...item.prompt ? [markdown(item.prompt)] : [],
      ...item.reason ? [markdown(item.reason)] : [], line(t('detail.requestUnavailable'))]
    case 'user_input_request': return [...item.questions.map(question => line(question.question)),
      line(t('detail.requestUnavailable'))]
    case 'secret_request': return [line(item.label), line(t('detail.requestUnavailable'))]
    case 'link_request': return [line(item.reason)]
    default: return [line(t('detail.viewerUnavailable'))]
  }
}
