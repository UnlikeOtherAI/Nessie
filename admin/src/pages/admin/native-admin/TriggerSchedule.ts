import { CRON_PRESETS } from '../../../components/features/triggers/ScheduledTriggerFields'
import { toDatetimeLocalValue } from '../../../components/features/triggers/trigger-timing'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'
import { changeTrigger, type Editor } from './TriggerFields'

function dateField(editor: Editor, id: 'nextRunAt' | 'until', label: string, optional: boolean): AdminItem[] {
  const value = editor.form[id]
  const items: AdminItem[] = []
  const set = (date: string) => changeTrigger(editor, { [id]: date })
  // Do not set a first or last run just because the picker was shown.
  if (!value || optional) items.push({ id: 'use-' + id, kind: 'switchRow', label, checked: !!value,
    run: () => {
      const start = id === 'until' && editor.form.nextRunAt ? Date.parse(editor.form.nextRunAt) : Date.now()
      set(value ? '' : toDatetimeLocalValue(new Date(start + (id === 'until' ? 86400000 : 3600000)).toISOString()))
    } })
  if (value) items.push({ id, kind: 'dateTime', form: id, label, value: String(Date.parse(value)),
    run: values => set(toDatetimeLocalValue(new Date(Number(values[id])).toISOString())) })
  return items
}

export function scheduleItems(editor: Editor): AdminItem[] {
  const { form, mode, t } = editor
  const items: AdminItem[] = []
  if (form.triggerType === 'scheduled') {
    if (mode === 'create') items.push(pick('schedule', t('fields.scheduleMode'), form.scheduleMode, [
      { value: 'once', label: t('fields.oneOff') }, { value: 'cron', label: t('fields.cron') },
    ] as const, scheduleMode => changeTrigger(editor, { scheduleMode })))
    if (form.scheduleMode === 'once') return [...items, ...dateField(editor, 'nextRunAt', t('fields.runAt'), false)]
    items.push(pick('preset', t('fields.repeats'), form.cron,
      CRON_PRESETS.map(preset => ({ value: preset.cron, label: t('fields.presets.' + preset.key) })),
      cron => changeTrigger(editor, { cron })),
    { id: 'summary', kind: 'notice', label: form.cron.trim()
      ? t('fields.runsSummary', { summary: describeRepeatingSchedule(form.cron) }) : t('fields.chooseRepeat') },
    textField('cron', t('fields.timingExpression'), form.cron, cron => changeTrigger(editor, { cron }, true),
      { detail: t('fields.cronHelp') }),
    textField('zone', t('fields.timezone'), form.timezone, timezone => changeTrigger(editor, { timezone }, true),
      { placeholder: 'Europe/London' }))
  } else if (form.triggerType === 'interval') {
    items.push(textField('minutes', t('fields.everyNMinutes'), form.intervalMinutes,
      intervalMinutes => changeTrigger(editor, { intervalMinutes }, true)),
    ...dateField(editor, 'nextRunAt', t('fields.firstRun'), true),
    ...dateField(editor, 'until', t('fields.stopAfter'), true),
    { id: 'end-hint', kind: 'notice', label: t('fields.stopAfterHelp') })
  } else return []
  items.push({ id: 'rolling', kind: 'switchRow', label: t('summary.rolling'), detail: t('fields.rollingHelp'),
    checked: form.rollingStatus, run: () => changeTrigger(editor, { rollingStatus: !form.rollingStatus }) })
  return items
}
