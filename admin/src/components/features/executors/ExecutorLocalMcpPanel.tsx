import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  EXECUTOR_KELPIE_MCP_SERVER_NAME,
  type ExecutorLocalMcpReport,
  type ExecutorLocalMcpStatus,
  type KelpieDevice,
} from '@nessie/schemas'

import type { ExecutorDescriptorRevisionView } from '../../../facades/executors/local-mcp'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { formatRelativeTime } from '../../../i18n/formatters'

/**
 * What the daemon last said about each local MCP server its policy names, and
 * — for Kelpie — which browsers answered on its network.
 *
 * Everything here is a snapshot carried on a heartbeat, never a live read:
 * the daemon may be offline, and Kelpie instances announce and leave on their
 * own. So every entry carries the age of the observation it came from, and
 * the three empty-flavoured states stay distinct, because they send a person
 * to different actions:
 *
 * - report absent — this daemon has never said anything (too old, or never
 *   connected since); nothing is known, and the screen says exactly that;
 * - `kelpieDevices` absent — the daemon never probed the network, which says
 *   nothing about whether a browser is out there;
 * - `kelpieDevices: []` — Kelpie answered and no browser did: the remedy is
 *   to open Kelpie on a device, not to install it.
 *
 * The sessions the built-in coding bridge has open are listed on the
 * computer's Sessions tab, with Close for the person who paired it.
 */

export type ExecutorLocalMcpPanelProps = {
  descriptorRevisions?: readonly ExecutorDescriptorRevisionView[]
  localMcp?: ExecutorLocalMcpReport
}

const text = (key: string, values?: Record<string, string>): string =>
  i18n.t(`localApps.${key}`, { ns: 'computerPage', ...values })

const ageOf = (timestamp: string): string => formatRelativeTime(timestamp, i18n.language)

export const serverDisplayName = (server: string): string =>
  server === EXECUTOR_KELPIE_MCP_SERVER_NAME
    ? 'Kelpie'
    : server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME ? text('codingSessions') : server

/** The catalog names a reason the way the report does; anything else is plain "unavailable". */
const unavailableReason = (status: ExecutorLocalMcpStatus): string => {
  switch (status.reason) {
    case 'not_installed':
    case 'launch_failed':
    case 'handshake_failed':
    case 'unsupported_platform':
    case 'not_probed':
      return status.reason
    default:
      return 'unavailable'
  }
}

const AvailabilityPill = ({ status }: { status: ExecutorLocalMcpStatus }) => {
  const reason = status.available ? 'available' : unavailableReason(status)
  const tone = status.available ? 'success' : reason === 'not_probed' ? 'muted' : 'warning'
  return <Pill size="sm" tone={tone} uppercase={false}>{text(`badge.${reason}`)}</Pill>
}

/**
 * The reason sentences are the decision this screen drives: "not installed"
 * sends a person to install Kelpie on that machine, while "installed but
 * nothing answered" sends them to open a browser — rendering them alike
 * would send half of them to the wrong one.
 */
export const unavailableCopy = (status: ExecutorLocalMcpStatus): string =>
  text(unavailableReason(status), { name: serverDisplayName(status.server) })

const KelpieDeviceRow = ({ device }: { device: KelpieDevice }) => {
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-[color:var(--tx)]">{device.name}</span>
        {device.model ? <span className="text-[color:var(--tx3)]">{device.model}</span> : null}
        {device.paired
          ? <Pill size="sm" tone="success" uppercase={false}>{text('badge.paired')}</Pill>
          : <Pill size="sm" tone="accent" uppercase={false}>{text('badge.pair')}</Pill>}
      </div>
      <p className="mt-0.5 text-[color:var(--tx3)]" title={device.lastSeenAt}>
        {text('lastSeen', { age: ageOf(device.lastSeenAt) })}
      </p>
      {device.paired ? null : (
        <p className="mt-0.5 text-[color:var(--tx2)]">
          {text('pairFirst')}
        </p>
      )}
    </li>
  )
}

const KelpieInventory = ({ status }: { status: ExecutorLocalMcpStatus }) => {
  if (status.server !== EXECUTOR_KELPIE_MCP_SERVER_NAME) return null
  if (!status.kelpieDevices) {
    return (
      <p className="mt-1 text-[color:var(--tx3)]">
        {text('devicesUnchecked')}
      </p>
    )
  }
  if (status.kelpieDevices.length === 0) {
    return (
      <p className="mt-1 text-[color:var(--tx2)]">
        {text('noDevices')}
      </p>
    )
  }
  return (
    <ul className="mt-1 grid gap-1">
      {status.kelpieDevices.map((device) => <KelpieDeviceRow device={device} key={device.id} />)}
    </ul>
  )
}

const ServerStatusBlock = ({ status }: { status: ExecutorLocalMcpStatus }) => (
  <div className="border-b border-[color:var(--sep)] py-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium text-[color:var(--tx)]">{serverDisplayName(status.server)}</span>
      <AvailabilityPill status={status} />
      <span className="text-[color:var(--tx3)]" title={status.observedAt}>
        {text('observed', { age: ageOf(status.observedAt) })}
      </span>
    </div>
    {!status.available ? <p className="mt-1 text-[color:var(--tx2)]">{unavailableCopy(status)}</p> : null}
    <KelpieInventory status={status} />
  </div>
)

export const localAppStatus = ({
  descriptorRevisions,
  localMcp,
}: ExecutorLocalMcpPanelProps) => {
  // Only the active revision's names carry a question worth asking — a
  // signed report takes effect when the machine submits it.
  const latest = [...(descriptorRevisions ?? [])].sort((a, b) => b.revision - a.revision)[0]
  const namedServers = [...new Set(latest?.reviewStatus === 'active' ? latest.mcpServers ?? [] : [])]
  const statuses = localMcp ?? []
  const unreported = namedServers.filter(
    (name) => !statuses.some((status) => status.server === name),
  )
  return { namedServers, statuses, unreported, localMcp }
}

export const ExecutorLocalMcpPanel = (props: ExecutorLocalMcpPanelProps) => {
  // Draws again when the person changes language; the words come from `text`.
  useTranslation('computerPage')
  const { namedServers, statuses, unreported, localMcp } = localAppStatus(props)
  // A policy that fronts no server and a daemon with nothing to report leave
  // no decision here, so the section stays off the page entirely.
  if (namedServers.length === 0 && statuses.length === 0) return null
  return (
    <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3">
      <SectionLabel size="sm">{text('heading')}</SectionLabel>
      <p className="text-xs text-[color:var(--tx3)]">
        {text('note')}
      </p>
      {!localMcp ? (
        <p className="text-xs text-[color:var(--tx2)]">
          {text('noReport')}
        </p>
      ) : null}
      {statuses.map((status) => (
        <ServerStatusBlock key={status.server} status={status} />
      ))}
      {unreported.map((name) => (
        <div className="border-b border-[color:var(--sep)] py-3 text-sm" key={name}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[color:var(--tx)]">{serverDisplayName(name)}</span>
            <Pill size="sm" tone="muted" uppercase={false}>
              {text(localMcp ? 'badge.missingFromReport' : 'badge.neverReported')}
            </Pill>
          </div>
          <p className="mt-1 text-[color:var(--tx2)]">
            {text(localMcp ? 'missingFromReport' : 'neverReported')}
          </p>
        </div>
      ))}
    </div>
  )
}
