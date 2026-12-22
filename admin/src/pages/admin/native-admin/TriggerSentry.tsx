import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { takesTickets } from '../../../components/features/projects/kanban/TicketSearchPicker'
import { useSentryFields } from '../../../components/features/triggers/SentryWebhookFields'
import { useTicketSearch } from '../../../facades/tasks/epic-hooks'
import { usePresentedTask } from '../../../facades/tasks/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'
import { type TriggerPanel } from './TriggerFields'
import { TriggerSheet } from './TriggerSheet'
import { AdminContent, useAdminList } from './AdminContent'

export function SentryFields(panel: TriggerPanel) {
  const { form, setForm, savedTrigger: trigger, webhookUrl, edit } = panel.editor
  const { t: common } = useTranslation('common')
  const { t: projectsT } = useTranslation('projects')
  const data = useSentryFields({ form, setForm, trigger, webhookUrl })
  const { t: triggers, settings, projects, boards, types, update, secretResult, saveSecret, endpoint } = data
  const [selecting, select] = useState<number>()
  const [short, setShort] = useState(false)
  const [version, setVersion] = useState(0)
  const patch: typeof data.patch = next => { edit.touchNative('organizationSlug' in next); data.patch(next) }
  const patchRoute: typeof data.patchRoute = (index, next) => {
    edit.touchNative('projectSlug' in next)
    data.patchRoute(index, next)
  }
  const items: AdminItem[] = [...panel.items, pick('mode', triggers('sentry.mode'), settings.mode, [
    { value: 'new_issues', label: triggers('sentry.newIssues') }, { value: 'every_event', label: triggers('sentry.everyEvent') },
  ] as const, mode => patch({ mode })), { id: 'cost', kind: 'notice', label: triggers('sentry.costHint') }]
  if (settings.mode === 'every_event') items.push({ id: 'business', kind: 'notice', label: triggers('sentry.businessHint') })
  const reset = { bugTypeId: '', routes: settings.routes.map(route => ({ ...route, epicId: '' })) }
  items.push(textField('slug', triggers('sentry.organisation'), settings.organizationSlug,
    organizationSlug => patch({ organizationSlug })),
  pick<string>('project', triggers('sentry.project'), settings.projectId, [{ value: '', label: triggers('sentry.chooseProject') },
    ...projects.map(p => ({ value: p.id, label: p.name }))], projectId => patch({ projectId, boardId: '', ...reset })),
  pick<string>('board', triggers('sentry.board'), settings.boardId, [{ value: '', label: triggers('sentry.chooseBoard') },
    ...boards.filter(b => !b.managedSourceId).map(b => ({ value: b.id, label: b.name }))],
  boardId => patch({ boardId, ...reset })),
  pick('bug', triggers('sentry.type'), settings.bugTypeId, [{ value: '', label: triggers('sentry.chooseType') },
    ...types.filter(row => row.role === 'standard').map(row => ({ value: row.id, label: row.name }))],
  bugTypeId => patch({ bugTypeId })), { id: 'routes', kind: 'row', label: triggers('sentry.routes') })
  if (selecting !== undefined && settings.boardId && settings.routes[selecting]) {
    return <EpicPicker {...panel} board={settings.boardId} current={settings.routes[selecting].epicId}
      close={() => select(undefined)} choose={epicId => { patchRoute(selecting, { epicId }); select(undefined) }} />
  }
  settings.routes.forEach((route, i) => {
    const id = 'route-' + i
    items.push(textField(id, triggers('sentry.projectSlug'), route.projectSlug, projectSlug => patchRoute(i, { projectSlug })))
    if (types.some(row => row.role === 'epic')) items.push({ id: id + '-epic', kind: 'row',
      label: projectsT('taskDialog.epic'), detail: route.epicId || projectsT('taskDialog.epicNone'), run: () => select(i) })
    items.push({ id: id + '-remove', kind: 'button', label: triggers('sentry.removeRoute'), disabled: settings.routes.length === 1,
      run: () => patch({ routes: settings.routes.filter((_, index) => index !== i) }) })
  })
  const id = trigger ? 'signature-' + version : 'signature'
  items.push({ id: 'add-route', kind: 'button', label: triggers('sentry.addRoute'),
    run: () => patch({ routes: [...settings.routes, { projectSlug: '', epicId: '' }] }) },
  { id, kind: 'secret', form: 'signature', label: triggers('sentry.secret'), required: true,
    detail: triggers(trigger ? 'sentry.secretSaved' : 'sentry.secretNeeded'), error: short ? triggers('sentry.secretRequired') : undefined })
  if (trigger) items.push({ id: 'save-secret', kind: 'submit', form: 'signature', label: triggers('sentry.saveSecret'),
    disabled: update.isPending, run: values => {
      const value = values[id]?.trim() ?? ''
      setShort(value.length < 16)
      if (value.length >= 16) void saveSecret(value, () => setVersion(n => n + 1))
    } })
  if (secretResult) items.push({ id: 'result', kind: 'notice', label: secretResult })
  items.push(endpoint ? { id: 'endpoint', kind: 'code', label: triggers('sentry.endpoint'), value: endpoint,
    copy: common('copy'), copied: common('copied') }
    : { id: 'endpoint', kind: 'row', label: triggers('sentry.endpoint'), detail: triggers('sentry.endpointAfterSave') },
  { id: 'setup', kind: 'notice', label: triggers('sentry.setup') })
  return <TriggerSheet {...panel} items={items} />
}

function EpicPicker({ frame, board, current, close, choose }: TriggerPanel & {
  board: string; current: string; close: () => void; choose: (id: string) => void
}) {
  const { t: projectsT } = useTranslation('projects')
  const { t: common } = useTranslation('common')
  const [text, setText] = useState('')
  const { state } = useAdminList()
  const query = useTicketSearch({ boardId: board, isEpic: true }, text, true)
  const selected = usePresentedTask(current || undefined)
  const items: AdminItem[] = [textField('search', projectsT('taskDialog.epic'), text, setText)]
  if (current && selected.data?.id === current) items.push({ id: 'current', kind: 'row',
    label: selected.data.title ?? selected.data.purpose ?? projectsT('task.untitled') })
  const loading = state(query)
  if (loading) items.push(...loading)
  else if (!query.data?.length) items.push({ id: 'none', kind: 'empty', label: projectsT('taskDialog.epicNoneFound') })
  else if (!query.isPlaceholderData) for (const row of query.data) items.push({ id: 'epic-' + row.id, kind: 'row',
    label: row.title ?? row.purpose ?? projectsT('task.untitled'),
    run: takesTickets(row, true) ? () => choose(row.id) : undefined })
  items.push({ id: 'clear', kind: 'button', label: projectsT('taskDialog.epicNone'), run: () => choose('') },
    { id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent {...frame} sheet={{ items, close, title: projectsT('taskDialog.epic') }} />
}
