import { useWorkflowOrganize } from '../../../components/features/workflow-designer/WorkflowT3OrganizeFields'
import { fromLocalInput, toLocalInput } from '../../../lib/local-datetime'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'

export function useOrganizeFields(tool: string, args: Record<string, unknown>,
  patch: (args: Record<string, unknown>) => void) {
  const { t, modes, action, target, groups, group, timestamp } = useWorkflowOrganize(tool, args)
  const items: AdminItem[] = []
  if (!['dev_thread_organize', 'dev_thread_group'].includes(tool)) return items
  items.push(pick('action', t('t3Organize.action'), action, modes.map(([value, label]) =>
    ({ value, label: t('t3Organize.' + label) })), next => patch({ action: next, target })))
  if (!action) return items
  items.push(pick('target', t('t3Organize.targetSession'), target, [
    { value: 'current', label: t('t3Organize.currentSession') },
    { value: 'superseded', label: t('t3Organize.supersededSessions') },
  ], value => {
    const next: Record<string, unknown> = { ...args, target: value }
    delete next.sessionId
    delete next.retire
    patch(next)
  }))
  if (action === 'snooze') {
    if (typeof args.snoozedUntil === 'string') items.push({ id: 'snooze', kind: 'dateTime', form: 'snooze',
      label: t('t3Organize.snoozeDialog.when'), value: Number.isFinite(Date.parse(timestamp)) ? toLocalInput(timestamp) : '',
      run: values => patch({ ...args, snoozedUntil: fromLocalInput(values.snooze ?? '') ?? '' }) })
    items.push(textField('minutes', t('t3Organize.snoozeMinutes'), String(args.snoozeMinutes ?? ''), value => {
      const next = { ...args }
      delete next.snoozedUntil
      delete next.snoozeMinutes
      patch(value ? { ...next, snoozeMinutes: Number(value) } : next)
    }))
  }
  if (action === 'group') items.push(pick('group', t('t3Organize.group'), group?.id ?? '',
    groups.map(entry => ({ value: entry.id, label: entry.name })),
    value => patch({ action, target, group: groups.find(entry => entry.id === value) })))
  if (action === 'create_group') items.push(textField('group-name', t('t3Organize.groupDialog.name'),
    String(args.name ?? ''), name => patch({ ...args, name }), { limit: 80 }))
  return items
}
