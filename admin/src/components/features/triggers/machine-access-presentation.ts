import {
  type ExecutorStandingPolicyEndedReason,
  type ExecutorStandingPolicySuspendedReason,
  type StandingPolicyMachineOption,
  type TriggerMachineAccessTicket,
  type TriggerMachineAccessView,
} from '@nessie/schemas'

import i18n from '../../../i18n/i18n'
import { triggerText } from './trigger-text'

/** Presentation of a ticket trigger's machine access; the server checks every choice again. */
const t = (key: string, values: Record<string, string | number> = {}): string =>
  triggerText(`machineAccess.${key}`, values)

const day = (value: string): string => {
  const date = new Date(value)
  const locale = i18n.isInitialized ? i18n.language : undefined
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time}`
}

const dollars = (amount: number): string => `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`
const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : t('listPair', { first: items.slice(0, -1).join(', '), last: items.at(-1) ?? '' })

export const MACHINE_ACCESS_STATE_TONE: Record<TriggerMachineAccessView['state'], 'muted' | 'accent' | 'success' | 'warning'> = {
  not_set_up: 'muted',
  awaiting_confirmation: 'accent',
  live: 'success',
  suspended: 'warning',
  ended: 'muted',
}

const suspendedBecause = (reason: ExecutorStandingPolicySuspendedReason, owner: string): string =>
  t(`suspended.${reason}`, { owner })
const endedBecause = (reason: ExecutorStandingPolicyEndedReason): string => t(`ended.${reason}`)

/** The section's one sentence under its state. */
export const machineAccessStateLine = (view: TriggerMachineAccessView): string => {
  const owner = view.author?.name ?? t('ownerFallback')
  const policy = view.policy
  switch (view.state) {
    case 'not_set_up': return t('stateLine.notSetUp')
    case 'awaiting_confirmation': return t('stateLine.awaiting', { owner })
    case 'live': {
      const since = policy?.confirmedAt ? t('stateLine.since', { time: day(policy.confirmedAt) }) : ''
      const machines = policy?.machines
        ? t('stateLine.onNamedMachines', { machines: listed(policy.machines.map((machine) => machine.label)) })
        : t(policy?.machineCount === 2 ? 'stateLine.onTwoMachines' : 'stateLine.onOneMachine', { owner })
      return t('stateLine.live', { since, machines, owner })
    }
    case 'suspended': {
      const because = policy?.suspendedReason
        ? suspendedBecause(policy.suspendedReason, owner) : t('stateLine.suspendedUnknown')
      return t('stateLine.suspended', { because, owner })
    }
    case 'ended': {
      const because = policy?.endedReason ? endedBecause(policy.endedReason) : t('stateLine.endedUnknown')
      const by = policy?.endedByName ? t('stateLine.by', { name: policy.endedByName }) : ''
      const at = policy?.endedAt ? t('stateLine.at', { time: day(policy.endedAt) }) : ''
      return t('stateLine.ended', { at, by, because, owner })
    }
  }
}

/** "4 hours and $20 a ticket, $60 a day" */
export const machineAccessLimitsLine = (limits: NonNullable<TriggerMachineAccessView['policy']>['limits']): string | null =>
  limits ? t('limitsLine', {
    hours: limits.ticketHours,
    hourUnit: t(limits.ticketHours === 1 ? 'hour' : 'hours'),
    ticketUsd: dollars(limits.ticketUsd),
    dailyUsd: dollars(limits.dailyUsd),
  }) : null

/** One ticket's place, showing a machine name only when the viewer may know it. */
export const machineAccessTicketLine = (ticket: TriggerMachineAccessTicket): string => {
  switch (ticket.status) {
    case 'active': return ticket.machineLabel
      ? t('ticket.workingOn', { machine: ticket.machineLabel }) : t('ticket.working')
    case 'queued': {
      const position = ticket.position ? t('ticket.position', { position: ticket.position }) : ''
      const reason = ticket.stateReason === 'queued_machines_offline' ? t('ticket.machinesOffline')
        : ticket.stateReason === 'queued_daily_limit' ? t('ticket.dailyLimit') : t('ticket.machinesBusy')
      return t('ticket.queued', { position, reason })
    }
    case 'waiting_machine': return ticket.stateReason === 'machine_offline'
      ? t('ticket.offline', {
        machine: ticket.machineLabel ?? t('ticket.itsMachine'),
        since: ticket.offlineSince ? t('ticket.since', { time: day(ticket.offlineSince) }) : '',
      })
      : ticket.stateReason === 'machine_access_suspended'
        ? t('ticket.waitingPaused') : t('ticket.waiting')
    case 'parked': return t('ticket.parked')
    default: return t('ticket.ended')
  }
}

export type MachineAccessChoices = {
  allowAnyCommand: boolean
  roots: readonly string[]
  ticketUsd: number
}

/** A local refusal based on the machine's reviewed facts. */
export const machineOptionRefusal = (
  option: StandingPolicyMachineOption,
  choices: MachineAccessChoices,
): string | null => {
  if (option.refusal) {
    // The server's sentence is the fallback in English; its structural reason gives translated UI copy.
    return i18n.isInitialized && i18n.language !== 'en-GB' && i18n.language !== 'en-US'
      ? t(`refusal.${option.refusal.reason}`, { machine: option.label }) : option.refusal.sentence
  }
  const facts = option.facts
  if (!facts) return t('refusal.noFacts', { machine: option.label })
  if ((facts.permissionMode === 'bypassPermissions' || facts.unaskedCommands === 'any') && !choices.allowAnyCommand) {
    return t('refusal.anyCommand', { machine: option.label, option: t('allowAnyCommand') })
  }
  if (facts.turnBudgetUsd !== null && facts.turnBudgetUsd > choices.ticketUsd) {
    return t('refusal.overBudget', {
      machine: option.label, turnUsd: dollars(facts.turnBudgetUsd), ticketUsd: dollars(choices.ticketUsd),
    })
  }
  const missing = choices.roots.filter((root) => !facts.rootNames.includes(root))
  if (missing.length > 0) return t('refusal.missingRoot', { machine: option.label, roots: listed(missing) })
  return null
}

/** The coding folders every chosen machine has: the ones ticket work may use. */
export const sharedCodingRoots = (options: readonly StandingPolicyMachineOption[]): string[] => {
  const [first, ...rest] = options.map((option) => option.facts?.rootNames ?? [])
  return (first ?? []).filter((root) => rest.every((roots) => roots.includes(root)))
}

/** The machine's reviewed Claude Code facts in one sentence. */
export const machineOptionFacts = (option: StandingPolicyMachineOption): string | null => {
  const facts = option.facts
  if (!facts) return null
  const budget = facts.turnBudgetUsd === null
    ? t('facts.noTurnBudget') : t('facts.turnBudget', { amount: dollars(facts.turnBudgetUsd) })
  const merge = t(facts.mergeCommands.length === 4 ? 'facts.canMerge' : 'facts.cannotMerge')
  return t('facts.summary', {
    budget, folders: t(facts.rootNames.length === 1 ? 'facts.folder' : 'facts.folders'),
    roots: listed(facts.rootNames), merge,
  })
}
