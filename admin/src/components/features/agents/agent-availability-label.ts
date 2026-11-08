import { LOCAL_CLI_ENGINES, localCliEngineOfModelName, type AgentAvailabilityView } from '@nessie/schemas'

type Translate = (key: string, options?: Record<string, unknown>) => string

/**
 * What a local agent's availability badge says, and whether its Settings can
 * repair it. A binding whose saved proof no longer holds is not offline: the
 * person chooses the model again. On a computer shared with the team the label
 * says where it runs and when it is full. Claude Code or Codex on a computer
 * says which, and what stops it there — paused, turned off or signed out on
 * the computer is fixed there, so no Repair link is offered for it.
 */
export const agentAvailabilityLabel = (input: {
  state: 'online' | 'offline' | 'unknown'
  value: AgentAvailabilityView | undefined
  provider: string | null | undefined
}, t: Translate): { label: string; shown: string; fixedOnComputer: boolean } => {
  const { state, value } = input
  const chatgpt = (value?.inference?.provider ?? input.provider) === 'executor/chatgpt'
  const shown = state === 'offline' && value?.reason === 'needs_reauthorization' ? 'reselect'
    : chatgpt ? state
    : state === 'offline' && value?.reason === 'not_shared' ? 'notShared'
    : state === 'online' && value?.reason === 'busy' ? 'busy'
    : state === 'online' && value?.inference?.sharedWithTeam ? 'shared' : state
  const engine = localCliEngineOfModelName(value?.inference?.modelName)
  const cli = engine && shown !== 'reselect' && shown !== 'notShared'
    ? state === 'online' ? shown === 'busy' ? 'busy' : 'online'
      : state === 'offline' && value?.reason && ['turned_off', 'signed_out', 'paused'].includes(value.reason)
        ? value.reason
        // The computer reports no such CLI: it is not installed there (any more).
        : state === 'offline' && value?.reason === 'model_missing' ? 'not_installed' : state
    : null
  const label = engine && cli
    ? t(`availability.cli.${cli}`, { computer: value?.inference?.computerLabel,
      engine: LOCAL_CLI_ENGINES[engine].label, program: LOCAL_CLI_ENGINES[engine].program })
    : t(chatgpt ? `availability.chatgpt.${shown}` : `availability.${shown}`,
      { computer: value?.inference?.computerLabel })
  return { label, shown,
    fixedOnComputer: cli === 'turned_off' || cli === 'signed_out' || cli === 'paused' || cli === 'not_installed' }
}
