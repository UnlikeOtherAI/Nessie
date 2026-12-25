import type { MeResponse } from '../contract'
import type { TeamIds } from '../links/classify'
import { fieldsOf, readData, textOf } from '../navigation/read'
import type { SessionRequest } from '../session/request'
import type { TeamInterface } from '../session/teams'

export type Invitation = NonNullable<MeResponse['uoaPendingInvites']>[number]

/** The invitations this app can open, as the service that owns them lists them now. */
export const invitationsOf = (me: MeResponse, scope: TeamInterface): Invitation[] =>
  (me.uoaPendingInvites ?? []).filter(invite => (invite.interface === 'family' ? 'family' : 'work') === scope)

/** Two organisations can both have a team called “General”, so the organisation is part of the name. */
export const invitationLabel = ({ orgName, teamName }: Invitation): string =>
  orgName?.trim() ? `${teamName} · ${orgName.trim()}` : teamName

const answerOf = (request: SessionRequest, invite: Invitation, answer: 'accept' | 'decline'): Promise<unknown> =>
  readData(request, `/api/v1/identity/team/invitations/${encodeURIComponent(invite.inviteId)}/${answer}`, {
    method: 'POST', body: { organizationId: invite.organizationId, teamId: invite.teamId },
  })

/** The team the person has joined. It is not open yet. */
export const acceptInvitation = async (request: SessionRequest, invite: Invitation): Promise<TeamIds> => {
  const joined = fieldsOf(await answerOf(request, invite, 'accept'))
  const organizationId = textOf(joined.organizationId)
  const teamId = textOf(joined.teamId)
  if (!organizationId || !teamId) throw new Error('An accepted invitation came back without its team.')
  return { organizationId, teamId }
}

export const declineInvitation = async (request: SessionRequest, invite: Invitation): Promise<void> => {
  await answerOf(request, invite, 'decline')
}
