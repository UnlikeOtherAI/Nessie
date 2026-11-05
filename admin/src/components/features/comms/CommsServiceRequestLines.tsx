import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { COMMS_SERVICE_SETTLED_STATUSES, type CommsConversationServiceRequest } from '@nessie/schemas'

import { Icon } from '../../primitives/icons'

const activityPath = ({ activity }: CommsConversationServiceRequest): string => {
  const base = `/comms/accounts/${encodeURIComponent(activity.endpointId)}/activity`
  return activity.threadId ? `${base}?thread=${encodeURIComponent(activity.threadId)}` : base
}

/**
 * The service requests a customer message led to, one line each under it
 * (docs/standards/clients-services.md → "Admin surface"): which service, how
 * far it got, and the way into the request's own thread in the channel's
 * Agent activity, where its approval, browser and result are.
 */
export const CommsServiceRequestLines = ({ requests }: { requests: CommsConversationServiceRequest[] }) => {
  const { t } = useTranslation('comms')
  return (
    <ul className="grid gap-1" data-testid="service-requests">
      {requests.map((request) => {
        const settled = COMMS_SERVICE_SETTLED_STATUSES.includes(request.status)
        const trouble = request.status === 'failed' || request.status === 'expired' || request.status === 'not_possible'
        return (
          <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" data-request-status={request.status}
            key={request.requestId}>
            <span className="flex min-w-0 items-center gap-1.5 text-[color:var(--tx2)]">
              <Icon name={settled ? 'check' : 'clock'} size="xs" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {t('services.request.label', { name: request.serviceName })}
              </span>
            </span>
            <span aria-hidden="true" className="text-[color:var(--tx3)]">·</span>
            <span className={trouble ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}>
              {t(`services.request.status.${request.status}`)}
            </span>
            <Link className="text-[color:var(--lnk)] hover:underline" to={activityPath(request)}>
              {t('services.request.open')}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
