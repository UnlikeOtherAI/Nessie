import { Suspense, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../primitives/icons'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useKelpieControl, useKelpieDevices, useKelpieJobs } from '../../../facades/kelpie/hooks'
import { toolbarButtonClass } from '../channels/channel-presentation'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { nativeKelpieClientId, nativeKelpieInstallationId } from '../../../lib/native-kelpie'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'
import { useNativeKelpiePresentation } from './useNativeKelpiePresentation'
import { formErrorMessage } from '../../../facades/forms/form-errors'

const KelpiePicker = lazyDoorway(() =>
  import('./KelpiePicker').then((module) => module.KelpiePicker))

/** Selection is explicit message context. A retry captures the same reference
 * in the composer's durable send attempt; conversation changes discard it. */
export const useKelpieComposer = (threadId?: string) => {
  const { t } = useTranslation('kelpie')
  const { me } = useAuthSession()
  const available = useNativeKelpieAvailable()
  const clientId = available ? nativeKelpieClientId() : null
  useNativeKelpiePresentation(threadId, clientId)
  const scope = `${me?.user.id}:${me?.context.teamId}:${threadId}`
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<{ scope: string; deviceId: string; label: string } | null>(null)
  const selected = selection?.scope === scope ? selection : null
  const devices = useKelpieDevices(open)
  const jobs = useKelpieJobs(threadId, open && Boolean(threadId))
  const control = useKelpieControl()
  const subject = me?.auth?.uoaSubject
  const getSendExtras = useCallback(() => {
    const installationId = clientId && nativeKelpieInstallationId(subject)
    return {
      ...(selected ? { kelpieDeviceId: selected.deviceId } : {}),
      ...(clientId ? { nativeBrowserClientId: clientId } : {}),
      ...(installationId ? { nativeBrowserInstallationId: installationId } : {}),
    }
  }, [clientId, selected, subject])
  return {
    getSendExtras,
    button: threadId ? <button type="button" className={`${toolbarButtonClass} min-h-11 min-w-11 gap-2 px-2`}
      style={{ minHeight: 44, minWidth: 44, ...(selected ? { width: 'auto' } : {}) }}
      aria-label={selected ? t('selectedNamed', { name: selected.label }) : t('choose')}
      title={selected ? t('selectedNamed', { name: selected.label }) : t('choose')}
      aria-pressed={Boolean(selected)} onClick={() => setOpen(true)}
      onFocus={KelpiePicker.preload} onPointerEnter={KelpiePicker.preload}>
      <Icon name="globe" size="md" />
      {selected ? <span className="max-w-24 truncate text-xs">{selected.label}</span> : null}
    </button> : null,
    dialog: open ? (
      <Suspense fallback={null}>
        <KelpiePicker open onClose={() => setOpen(false)} devices={devices.data ?? []}
          jobs={jobs.data ?? []} selectedId={selected?.deviceId ?? null}
          loading={devices.isPending} failed={devices.isError || jobs.isError}
          actionError={control.error ? formErrorMessage(control.error, t('actionFailed')) : undefined}
          pending={control.isPending} onClear={() => setSelection(null)}
          onSelect={device => { if (threadId) setSelection({ scope, deviceId: device.id, label: device.label }) }}
          onStop={id => control.mutate({ kind: 'stop', id })} />
      </Suspense>
    ) : null,
  }
}
