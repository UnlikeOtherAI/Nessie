import type { AppConnectionSummaryRecord, MandatoryScope } from '@nessie/schemas'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useAudienceEdit } from '../../../components/features/apps/AppAudienceDialog'
import {
  audienceReady, useAudienceTarget, useCustomRecipients, type AudienceDraft,
} from '../../../components/features/apps/AppAudienceField'
import { appConnectScopeCopy } from '../../../components/features/apps/app-connect-scope'
import { useMandatoryControls } from '../../../components/features/apps/MandatoryAppSettings'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'

type Render = (items: AdminItem[]) => ReactElement
type AudienceProps = { draft: AudienceDraft; set: (draft: AudienceDraft) => void; render: Render }
const options = [
  ['user', 'connect.justYou'], ['team', 'connect.team'], ['channel', 'connect.channel'],
  ['project', 'connect.project'], ['custom', 'audience.custom'],
] as const

export function Audience({ draft, set, render }: AudienceProps) {
  const { choice, scopeId } = draft
  const { projects, channels, target } = useAudienceTarget(choice)
  const items: AdminItem[] = [{ id: 'audience', kind: 'select', label: appText('connect.chooseAudience'), selected: choice,
    choices: options.map(([id, label]) => ({ id, label: appText(label), run: () => set({ ...draft, choice: id, scopeId: '' }) })) }]
  if (choice === 'project' || choice === 'channel') {
    const project = choice === 'project'
    const label = appText(project ? 'connect.chooseProject' : 'connect.chooseChannel')
    items.push({ id: 'target', kind: 'select', label, selected: scopeId, choices: [
      { id: '', label, run: () => set({ ...draft, scopeId: '' }) },
      ...target.map(row => ({ id: row.id, label: row.name, run: () => set({ ...draft, scopeId: row.id }) })),
    ] })
    if (project ? projects.isError : channels.isError) items.push({ id: 'target-error', kind: 'notice',
      tone: 'danger', label: appText(project ? 'connect.projectError' : 'connect.channelError') })
  }
  items.push({ id: 'scope', kind: 'notice', label: appConnectScopeCopy(choice, target.find(row => row.id === scopeId)?.name) })
  if (choice === 'custom') return <Recipients draft={draft} set={set} render={rows => render([...items, ...rows])} />
  return render(items)
}

function Recipients({ draft, set, render }: AudienceProps) {
  const [query, search] = useState('')
  const { options, selected, choose, users, projects } = useCustomRecipients({
    value: draft.recipients, set: recipients => set({ ...draft, recipients }),
  })
  const items: AdminItem[] = [{ id: 'find', kind: 'field', value: query, form: 'find',
    label: appText('audience.address'), placeholder: appText('audience.search'), run: values => search(values.find ?? '') }]
  if (users.isError || projects.isError) items.push({ id: 'load-error', kind: 'notice', tone: 'danger',
    label: appText('audience.loadError') })
  const labels = new Map(options.map(row => [row.id, row.label]))
  const visible = options.filter(row => !selected.includes(row.id)
    && row.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  for (const id of [...selected, ...visible.map(row => row.id)]) {
    const checked = selected.includes(id)
    items.push({ id: 'choose-' + id, kind: 'switchRow', label: labels.get(id) ?? appText('audience.unavailable'), checked,
      run: () => choose(checked ? selected.filter(key => key !== id) : [...selected, id]) })
  }
  return render(items)
}

export function EditAudience({ frame, connection, close }: {
  frame: AccountFrame; connection: AppConnectionSummaryRecord; close: () => void
}) {
  const { draft, setDraft, accountLabel, setAccountLabel, save, submit } = useAudienceEdit(connection, close)
  const cancel = () => { if (!save.isPending) close() }
  return <Audience draft={draft} set={setDraft} render={rows => {
    const items: AdminItem[] = [{ id: 'account', kind: 'field', form: 'account', label: appText('nativeTools.account'),
      value: accountLabel, limit: 80, run: values => setAccountLabel(values.account ?? '') }, ...rows]
    if (save.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(save.error, appText('audience.failed')) })
    items.push({ id: 'save', kind: 'button', primary: true, disabled: !audienceReady(draft) || save.isPending,
      label: appText('audience.save'), run: submit },
    { id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: save.isPending, run: cancel })
    return <AdminContent {...frame} sheet={{ title: appText('audience.edit'), close: cancel, items }} />
  }} />
}

export function Mandatory({ appId, render }: { appId: string; render: Render }) {
  const { t } = useTranslation('common')
  const { state, control, projects, setProjectId, projectId, save } = useMandatoryControls(appId)
  if (!state?.manageTeam && !state?.manageOrganization) return render([])
  const items: AdminItem[] = []
  const show = (scope: MandatoryScope) => {
    const { rule, project, update } = control(scope)
    const id = 'mandatory-' + scope
    if (project) {
      const label = appText('connect.chooseProject')
      items.push({ id: 'project', kind: 'select', label, selected: projectId, choices: [
        { id: '', label, run: () => setProjectId('') },
        ...(projects.data ?? []).map(row => ({ id: row.id, label: row.name, run: () => setProjectId(row.id) })),
      ] })
    }
    items.push({ id, kind: 'switchRow', label: appText('mandatory.' + scope), checked: Boolean(rule),
      run: save.isPending || (project && !projectId) ? undefined : () => update(!rule, rule?.sortOrder ?? 100) })
    if (!rule) return
    const field = id + '-' + rule.scopeId + '-' + rule.sortOrder
    items.push({ id: field, kind: 'field', form: id, label: appText('mandatory.order'), value: String(rule.sortOrder),
      limit: 5, disabled: save.isPending, required: true },
    { id: id + '-save', kind: 'submit', form: id, label: t('save'), disabled: save.isPending, run: values => {
      const rank = Number(values[field])
      if (values[field]?.trim() && Number.isInteger(rank) && rank >= 0 && rank <= 10000) update(true, rank)
    } })
  }
  if (state.manageTeam) show('team')
  if (state.manageOrganization) { show('organization'); show('project') }
  items.push({ id: 'mandatory-help', kind: 'notice', label: appText('mandatory.personal') })
  if (save.isError) items.push({ id: 'mandatory-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(save.error, appText('mandatory.saveError')) })
  return render(items)
}
