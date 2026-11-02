export type Org = { id: string; createdAt: number; externalOrgId: string | null; name: string }
export type User = {
  id: string
  email: string | null
  uoaSub: string | null
  displayName: string | null
  avatarUrl: string | null
}
export type Project = {
  id: string
  name: string
  organizationId: string
  channelRoot: boolean
  createdAt: number
  teamId?: string
}
export type Team = {
  id: string
  name: string
  projectId: string
  externalTeamId: string | null
  externalOrgId: string | null
  createdAt: number
}
export type Channel = { id: string; teamId: string; visibility: string; createdAt: number }
export type OrgMember = { organizationId: string; userId: string; role: string }
export type ProjectMember = { projectId: string; userId: string; role: string }
export type TeamMember = { teamId: string; userId: string; role: string; createdAt: number }
export type ChannelMember = { channelId: string; userId: string }

