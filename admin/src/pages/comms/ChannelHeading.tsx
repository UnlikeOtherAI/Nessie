import type { ReactNode } from 'react'
import type { CommsEndpoint } from '@nessie/schemas'
import { CommsProviderMark } from '../../components/features/comms/CommsProviderMark'

/** A channel page's first row: its network, its name and address, and the state it is in. */
export const ChannelHeading = ({ endpoint, status }: { endpoint: CommsEndpoint; status: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
    <div className="flex min-w-0 items-start gap-2">
      <span className="flex h-6 items-center">
        <CommsProviderMark labelled provider={endpoint.provider} size={16} />
      </span>
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-[color:var(--tx)] [overflow-wrap:anywhere]">{endpoint.label}</h2>
        <p className="text-sm text-[color:var(--tx3)] [overflow-wrap:anywhere]">{endpoint.address}</p>
      </div>
    </div>
    {status}
  </div>
)
