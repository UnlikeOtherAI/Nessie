import { useEffect, useState } from 'react'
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
  const canDisconnect = devices.isSuccess && devices.data.some(device =>
    device.id === disconnect?.id && device.status !== 'revoked')
  useEffect(() => {
    if (disconnect && !canDisconnect) setDisconnect(null)
  }, [canDisconnect, disconnect])
  return <>
    <KelpieHome devices={devices} jobs={jobs}
      actionError={control.error ? formErrorMessage(control.error, t('actionFailed')) : undefined}
      pending={control.isPending} onDisconnect={setDisconnect}
      onAllow={device => control.mutate({ kind: 'allow', id: device.id })}
      onStop={id => control.mutate({ kind: 'stop', id })} />
    <ConfirmDialog open={Boolean(disconnect && canDisconnect)}
      title={t('disconnectNamed', { name: disconnect?.label ?? '' })}
      body={t('disconnectBody')} confirmLabel={t('disconnect')} cancelLabel={t('cancel')} destructive
      pending={control.isPending} onCancel={() => setDisconnect(null)}
      onConfirm={() => { if (disconnect && canDisconnect) control.mutate({ kind: 'revoke', id: disconnect.id },
        { onSuccess: () => setDisconnect(null) }) }} />
  </>
}
