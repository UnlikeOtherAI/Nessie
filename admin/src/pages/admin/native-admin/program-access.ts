import type { PairedAgentRow } from '../../../components/features/paired-agents/PairedAgentsTable'
import { credentialLifecycle, hasMailScope } from '../../../components/features/paired-agents/paired-agent-presentation'

/** Only a personal credential can expose account names or change a team grant. */
export function programAccess(credential: PairedAgentRow, personal: boolean, teamId?: string) {
  const active = personal && !!teamId && credentialLifecycle(credential) === 'active'
  const connected = !!credential.teams?.some(team => team.id === teamId)
  const home = !!teamId && credential.homeTeamId === teamId
  const teams = active && !credential.resourceTeamId
  const mail = personal && hasMailScope(credential.scopes)
  return {
    teamId: active ? teamId : undefined,
    teams,
    canAdd: teams && !connected,
    canExpand: teams && home && !credential.allTeams,
    showMail: mail,
    chooseMail: teams && !connected && mail,
    launchTeam: active && (home || connected) && credential.scopes.includes('coding_sessions_execute')
      ? teamId : undefined,
  }
}

export type ProgramAccess = ReturnType<typeof programAccess>
