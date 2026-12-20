import { DEV_T3_CATALOG_ID, type DevEnvironment, type DevMachine } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'

import { useDevEnvironmentWrites, useDevEnvironments } from '../../../../facades/dev/hooks'
import { useState } from 'react'
import { AppConnectById } from '../../apps/AppConnectById'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { labelUnregisteredDevEnvironments } from './unregistered-environments'

const STATE_TONE: Record<DevEnvironment['state'], PillTone> = {
  connected: 'success', unreachable: 'warning', signed_out: 'danger',
}

function saveErrorKey(error: unknown) {
  if (!(error instanceof ApiClientError)) return 't3.saveError'
  switch (error.code) {
    case 'HOST_NOT_VERIFIED': return 't3.remedy.hostNotVerified'
    case 'REGISTRATION_UNAVAILABLE': return 't3.remedy.registrationUnavailable'
    case 'CONFLICT': return 't3.remedy.inUse'
    default: return 't3.saveError'
  }
}

/**
 * T3 Code on each developer's machine, as Dev knows it: whether it answers,
 * which computer it runs on (so that computer's hours, limit and pause apply
 * to its sessions) and which agents its owner lets work through it.
 * The shared Apps dialog handles sign-in here. Registration and the machine
 * that governs a session stay on this screen.
 */
export const DevEnvironmentsSection = ({ machines }: { machines: DevMachine[] }) => {
  const { t } = useTranslation('dev')
  const [connecting, setConnecting] = useState(false)
  const environments = useDevEnvironments()
  const { add, bind } = useDevEnvironmentWrites()
  // An environment can only be said to run on a computer its owner can see.
  const own = machines.filter(machine => machine.viewer.owns)
  const connect = (
    <button className="admin-button admin-button-secondary min-h-11" type="button"
      onClick={() => setConnecting(true)}>{t('t3.connect')}</button>
  )
  return (
    <Section actions={connect} description={t('t3.description')} title={t('t3.title')}>
      {connecting && <AppConnectById identifier={DEV_T3_CATALOG_ID} personalOnly
        onClose={() => setConnecting(false)} onConnected={() => void environments.refetch()} />}
      <QueryState errorLabel={t('t3.loadError')} loadingLabel={t('t3.loading')} query={environments}>
        {() => {
          const { environments: rows, unregistered } = environments.data!
          const pending = labelUnregisteredDevEnvironments(unregistered)
          return (
            <div className="grid min-w-0 gap-4">
              {pending.map(app => (
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm" key={app.instanceId}>
                  <span>{t('t3.unregistered', { name: app.label })}</span>
                  <button className="admin-button admin-button-secondary min-h-11" disabled={add.isPending} type="button"
                    onClick={() => add.mutate({ instanceId: app.instanceId, machineId: null })}>
                    {t('t3.useForDev')}
                  </button>
                </div>
              ))}
              {add.isError || bind.isError ? <p className="text-sm text-[color:var(--danger)]" role="alert">
                {t(saveErrorKey(bind.error ?? add.error))}</p> : null}
              <DataTable
                columns={[
                  { key: 'environment', header: t('t3.columns.environment'), render: row => (
                    <span className="grid min-w-0 gap-0.5 py-1">
                      <strong className="min-w-0 break-words font-semibold">{row.label}</strong>
                      <span className="text-xs text-[color:var(--tx3)]">
                        {row.agents.length
                          ? t('t3.agents', { names: row.agents.map(agent => agent.name).join(', ') })
                          : t('t3.noAgents')}
                      </span>
                    </span>
                  ) },
                  { key: 'state', header: t('t3.columns.state'), render: row => (
                    <span className="grid justify-items-start gap-1">
                      <Pill size="sm" tone={STATE_TONE[row.state]}>{t(`t3.state.${row.state}`)}</Pill>
                      {row.state === 'connected' ? null : (
                        <span className="text-xs text-[color:var(--tx3)]">{t(`t3.remedy.${row.state}`)}</span>
                      )}
                    </span>
                  ) },
                  { key: 'machine', header: t('t3.columns.runsOn'), render: row => row.viewerOwns ? (
                    <select aria-label={t('t3.runsOnFor', { name: row.label })} className="admin-input min-h-11"
                      disabled={bind.isPending} value={row.machineId ?? ''}
                      onChange={event => bind.mutate({ id: row.id, machineId: event.target.value || null })}>
                      <option value="">{t('t3.notSet')}</option>
                      {own.map(machine => <option key={machine.id} value={machine.id}>{machine.label}</option>)}
                    </select>
                  ) : (
                    <span className="text-sm text-[color:var(--tx2)]">
                      {machines.find(machine => machine.id === row.machineId)?.label ?? t('t3.notSet')}
                    </span>
                  ) },
                ]}
                empty={unregistered.length ? undefined : t('t3.none')}
                expandable={false}
                label={t('t3.title')}
                rowKey={row => row.id}
                rows={rows}
                stackBelowSm
              />
            </div>
          )
        }}
      </QueryState>
    </Section>
  )
}
