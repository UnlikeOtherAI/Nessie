import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CrmFieldDefinitionSchema, CrmObjectSchema, LIFECYCLE_STAGE_ICONS, type CrmField, type CrmObject,
} from '@nessie/schemas'
import { crmScopeBase, useCrmAction } from '../../../../facades/comms-crm/records'
import { useAutosave } from '../../../../hooks/useAutosave'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Dialog } from '../../../shared/Dialog'
import { SaveStatus } from '../../../shared/SaveStatus'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { LifecycleStageRow } from '../LifecycleStageRow'
import { CrmMutationFeedback } from './CrmMutationFeedback'

type Option = CrmField['options'][number]
type Versions = { authorityVersion: string; schemaVersion: string }
/** When a change is sent: a press at once, typing once the person rests or leaves the field. */
type When = 'now' | 'rest'

const STALE = new Set(['CRM_AUTHORITY_CHANGED', 'CRM_SCHEMA_CHANGED'])

/**
 * The team's lifecycle stages, saved as they change (docs/standards/design-system.md →
 * "Settings save as they change"): a rename when the name is left or Enter is
 * pressed, an icon or colour as it is picked, an added or removed stage at once.
 * Every write sends the whole stage list with the CRM versions it was judged
 * against; a list that breaks the rules is held, with the rule shown, until it holds.
 */
export const LifecycleStageEditor = ({ schema, field, onClose }: {
  schema: CrmObject; field: CrmField; onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const api = useApiClient()
  const [options, setOptions] = useState(field.options)
  const [elsewhere, setElsewhere] = useState(false)
  // What the next write is judged against: the versions this dialog read, or,
  // after its own write moved them on, the versions read again just before it.
  const versions = useRef<Versions | null>({
    authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
  })
  const action = useCrmAction(schema, () => { versions.current = null })
  const readLive = async () => CrmObjectSchema.parse(await api.get(`${crmScopeBase(schema)}/schema`))
  const definitionOf = (next: Option[]) => {
    const trimmed = next.map((option) => ({ ...option, label: option.label.trim() }))
    const named = trimmed.every((option) => option.label && option.label.length <= 120)
    if (!trimmed.length || trimmed.length > 30 || !named) {
      return null
    }
    const definition = CrmFieldDefinitionSchema.safeParse({ key: field.key, label: field.label,
      description: field.description, type: 'select', multiple: field.multiple, options: trimmed })
    return definition.success ? definition.data : null
  }
  const autosave = useAutosave<{ options: Option[] }>(async ({ options: next }) => {
    const definition = definitionOf(next)
    if (!definition) return
    if (!versions.current) {
      const live = await readLive()
      versions.current = { authorityVersion: live.authorityVersion, schemaVersion: live.schemaVersion }
    }
    const outcome = await action.run({ method: 'put', path: `/fields/${encodeURIComponent(field.key)}`,
      body: { ...versions.current, field: definition } })
    if (!outcome) throw new Error('refused')
  })
  // Somebody else changed the stages first: show what the CRM holds now rather than overwrite it.
  useEffect(() => {
    if (!STALE.has(action.error)) return
    let current = true
    void api.get(`${crmScopeBase(schema)}/schema`).then((body) => {
      const live = CrmObjectSchema.parse(body)
      if (!current) return
      const stages = live.fields.find((item) => item.key === field.key)?.options
      if (stages) setOptions(stages)
      versions.current = { authorityVersion: live.authorityVersion, schemaVersion: live.schemaVersion }
      setElsewhere(true)
    }).catch(() => undefined)
    return () => { current = false }
  }, [action.error, api, field.key, schema])
  const confirming = action.result?.state === 'confirmation'
  const change = (next: Option[], when: When) => {
    setOptions(next)
    setElsewhere(false)
    if (!definitionOf(next)) return
    if (when === 'now') autosave.save({ options: next })
    else autosave.saveAfterRest({ options: next })
  }
  const invalid = !definitionOf(options)
  return (
    <Dialog onClose={() => { autosave.flush(); onClose() }} open title={t('lifecycle.edit')}>
      <div className="grid min-w-0 gap-4">
        <p className="text-sm text-[var(--tx2)]">{t('lifecycle.help')}</p>
        {invalid ? <Notice role="alert" tone="danger">{t('lifecycle.invalid')}</Notice> : null}
        {action.result?.state === 'confirmation' ? (
          <Notice role="status" tone="warning">
            <p className="mb-3 text-sm text-[color:var(--tx2)]">{action.result.message}</p>
            <button className="admin-button admin-button-primary" disabled={action.pending}
              onClick={() => void action.confirm()} type="button">{t('fields.confirm')}</button>
          </Notice>
        ) : action.result && action.result.state !== 'done' ? <CrmMutationFeedback action={action} showSaved={false} /> : null}
        <div className="max-h-[55dvh] overflow-y-auto">
          {options.map((option, index) => {
            const stage = { ...option, key: option.value }
            const edit = (patch: Partial<Option>, when: When) =>
              change(options.map((item, position) => position === index ? { ...item, ...patch } : item), when)
            return <LifecycleStageRow key={option.value} stage={stage} label={option.label} disabled={confirming}
              maxLength={120} choices={LIFECYCLE_STAGE_ICONS} current={option.icon ?? 'signpost'}
              choiceLabel={icon => t(`lifecycle.icons.${icon}`)} appearance={icon => ({ ...stage, icon })}
              onName={label => edit({ label }, 'rest')} onColor={color => edit({ color }, 'rest')}
              onMark={icon => edit({ icon }, 'now')} onCommit={autosave.flush}
              trailing={<button aria-label={t('lifecycle.remove', { name: option.label })}
                className="admin-button admin-button-secondary h-11 w-11 p-0" disabled={confirming}
                onClick={() => change(options.filter((_, position) => position !== index), 'now')} type="button">
                <Icon name="trash" />
              </button>} />
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button className="admin-button admin-button-secondary" disabled={confirming || options.length >= 30}
            onClick={() => change([...options, { value: `stage_${crypto.randomUUID().replaceAll('-', '')}`,
              label: t('lifecycle.newName'), icon: 'signpost' }], 'now')} type="button">{t('lifecycle.add')}</button>
          {elsewhere ? (
            <span className="min-h-5 text-xs text-[color:var(--tx3)]" role="status">{t('lifecycle.updatedElsewhere')}</span>
          ) : invalid ? null : (
            <SaveStatus error={action.error ? t(`fields.errors.${action.error}`, { defaultValue: t('fields.failed') }) : null}
              onRetry={autosave.retry} state={autosave.state} />
          )}
        </div>
      </div>
    </Dialog>
  )
}
