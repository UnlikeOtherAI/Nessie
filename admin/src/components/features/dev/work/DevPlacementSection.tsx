import { useId } from 'react'
import { DevPlatformSchema, type DevPlacement, type DevPlacementOption } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useDevPlacement, useSaveDevPlacement } from '../../../../facades/dev/hooks'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { availabilityText } from './dev-work-words'

const PLATFORMS = DevPlatformSchema.options

/**
 * Where a ticket's work may run: the platform it needs and, when a person
 * wants one in particular, the machine. Every machine is listed with whether
 * it can take the work now and, if not, the one reason why. A choice is saved
 * when it is made.
 */
export const DevPlacementSection = ({ taskId }: { taskId: string }) => {
  const { t, i18n } = useTranslation('dev')
  const id = useId()
  const view = useDevPlacement(taskId)
  const save = useSaveDevPlacement(taskId)
  const locale = i18n.resolvedLanguage ?? i18n.language
  const status = (option: DevPlacementOption) => availabilityText(option, t('placement.free'), t, locale)
  return (
    <Section description={t('placement.description')} title={t('placement.title')}>
      <QueryState errorLabel={t('placement.loadError')} loadingLabel={t('placement.loading')} query={view}>
        {() => {
          const { canEdit, options, placement } = view.data!
          const change = (next: DevPlacement) => save.mutate(next)
          const disabled = !canEdit || save.isPending
          return (
            <div className="grid min-w-0 gap-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="grid gap-2 text-sm">
                  <label htmlFor={`${id}-platform`}>{t('placement.platform')}</label>
                  <select className="admin-input min-h-11" disabled={disabled || placement.pinnedMachineId !== null}
                    id={`${id}-platform`}
                    value={placement.platform ?? ''}
                    onChange={event => change({
                      ...placement, platform: event.target.value ? DevPlatformSchema.parse(event.target.value) : null,
                    })}>
                    <option value="">{t('placement.anyPlatform')}</option>
                    {PLATFORMS.map(platform => (
                      <option key={platform} value={platform}>{t(`platform.${platform}`)}</option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-2 text-sm">
                  <label htmlFor={`${id}-machine`}>{t('placement.machine')}</label>
                  <select className="admin-input min-h-11" disabled={disabled} id={`${id}-machine`}
                    value={placement.pinnedMachineId ?? ''}
                    onChange={event => change({ ...placement, pinnedMachineId: event.target.value || null })}>
                    <option value="">{t('placement.agentChooses')}</option>
                    {options.map(option => (
                      <option key={option.machineId} value={option.machineId}>{option.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              {!canEdit ? <p className="text-sm text-[color:var(--tx2)]">{t('placement.readOnly')}</p> : null}
              {save.isError ? <p className="text-sm text-[color:var(--danger)]" role="alert">
                {t('placement.saveError')}</p> : null}
              <DataTable
                columns={[
                  { key: 'machine', header: t('placement.machine'), render: option => (
                    <span className="grid gap-0.5 py-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="font-semibold">{option.label}</strong>
                        {placement.pinnedMachineId === option.machineId ? (
                          <Pill size="sm" tone="accent">{t('placement.chosen')}</Pill>
                        ) : null}
                      </span>
                      <span className="text-xs text-[color:var(--tx3)]">
                        {[t(`machineKind.${option.kind}`), option.os ? t(`platform.${option.os}`) : null]
                          .filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  ) },
                  { key: 'use', header: t('machines.columns.sessions'), render: option => (
                    <span className="text-sm text-[color:var(--tx2)]">{t('machines.inUse', option.sessions)}</span>
                  ) },
                  { key: 'status', header: t('placement.canTakeIt'), render: option => (
                    <span className="flex flex-wrap items-center gap-2">
                      <Pill size="sm" tone={option.eligible ? 'success' : 'muted'}>
                        {option.eligible ? t('placement.yes') : t('placement.no')}
                      </Pill>
                      <span className="text-sm text-[color:var(--tx2)]">{status(option)}</span>
                    </span>
                  ) },
                ]}
                empty={t('placement.noMachines')}
                expandable={false}
                label={t('placement.title')}
                rowKey={option => option.machineId}
                rows={options}
                stackBelowSm
              />
            </div>
          )
        }}
      </QueryState>
    </Section>
  )
}
