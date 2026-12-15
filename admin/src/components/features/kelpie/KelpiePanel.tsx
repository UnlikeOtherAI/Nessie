import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KelpieAccountDevice } from '@nessie/schemas'
import { useKelpieControl, useKelpieDevices, useKelpieJobs } from '../../../facades/kelpie/hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { KelpieHome } from './KelpieHome'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export const KelpiePanel = () => {
  const { t } = useTranslation('kelpie')
  const devices = useKelpieDevices()
  const jobs = useKelpieJobs()
  const control = useKelpieControl()
  const [disconnect, setDisconnect] = useState<KelpieAccountDevice | null>(null)
  return <>
    <KelpieHome devices={devices.data ?? []} jobs={jobs.data ?? []} loading={devices.isPending}
      jobsLoading={jobs.isPending} failed={devices.isError || jobs.isError}
      actionError={control.error ? formErrorMessage(control.error, t('actionFailed')) : undefined}
      pending={control.isPending} onDisconnect={setDisconnect}
      onAllow={device => control.mutate({ kind: 'allow', id: device.id })}
      onStop={id => control.mutate({ kind: 'stop', id })} />
    <ConfirmDialog open={disconnect !== null} title={t('disconnectNamed', { name: disconnect?.label ?? '' })}
      body={t('disconnectBody')} confirmLabel={t('disconnect')} cancelLabel={t('cancel')} destructive
      pending={control.isPending} onCancel={() => setDisconnect(null)}
      onConfirm={() => { if (disconnect) control.mutate({ kind: 'revoke', id: disconnect.id },
        { onSuccess: () => setDisconnect(null) }) }} />
  </>
}
