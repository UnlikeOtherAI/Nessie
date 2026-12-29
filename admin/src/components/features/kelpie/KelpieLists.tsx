import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { QueryState } from '../../shared/QueryState'
import { KelpieActivity } from './KelpieActivity'
import { KelpieDeviceList } from './KelpieDeviceList'

type BrowserRead<T> = {
  data: T[] | undefined
  isError: boolean
  isFetching: boolean
  isPending: boolean
  refetch: (options: { cancelRefetch: false }) => unknown
}

export type KelpieListsProps = {
  devices: BrowserRead<KelpieAccountDevice>
  jobs: BrowserRead<KelpieJobSummary>
  pending?: boolean
  onStop: (id: string) => void
}

/** The picker and settings read the same inventory, but different activity.
 * Keep a successful list usable while the other read recovers. */
export const KelpieLists = ({ devices, jobs, pending, onStop, nativeAvailable, children,
  onDisconnect, onAllow, onSelect, selectedId }: KelpieListsProps & {
  nativeAvailable: boolean
  children?: ReactNode
  onDisconnect?: (device: KelpieAccountDevice) => void
  onAllow?: (device: KelpieAccountDevice) => void
  onSelect?: (device: KelpieAccountDevice) => void
  selectedId?: string | null
}) => {
  const { t } = useTranslation('kelpie')
  const failed = [devices, jobs].filter(read => read.isError)
  const rows = devices.isError ? [] : devices.data ?? []
  const activity = t(onSelect ? 'conversationActivity' : 'activity')
  return <>
    {failed.length ? (
      <QueryState className="py-2" loadingVariant="detail"
        loadingLabel={devices.isError ? t('browsers') : activity}
        errorLabel={devices.isError ? t('loadFailed') : t('activityLoadFailed')}
        query={{
          isError: true, isLoading: failed.every(read => read.isFetching),
          refetch: () => failed.forEach(read => { void read.refetch({ cancelRefetch: false }) }),
        }}>
        {() => null}
      </QueryState>
    ) : null}
    {!devices.isError && (!jobs.isError || rows.length > 0) ? (
      <KelpieDeviceList emptyMessage={nativeAvailable ? t('nativeEmpty') : undefined} devices={rows}
        loading={devices.isPending} pending={pending} onAllow={onAllow} onDisconnect={onDisconnect}
        selectedId={selectedId} onSelect={onSelect} />
    ) : null}
    {children}
    {!jobs.isError && (!devices.isError || jobs.data?.length) ? (
      <div><h3 className="mb-2 text-sm font-semibold">{activity}</h3>
        <KelpieActivity jobs={jobs.data ?? []} devices={rows} loading={jobs.isPending}
          pending={pending} onStop={onStop} /></div>
    ) : null}
  </>
}
