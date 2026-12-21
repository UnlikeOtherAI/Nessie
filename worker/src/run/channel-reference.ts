/** The actual owning project, never the project's team's legacy carrier. */
export const channelReferenceProjectSelect = {
  type: true,
  project: { select: { id: true, name: true, channelRoot: true } },
} as const

export type ChannelReferenceSource = {
  label: string
  type?: string
  slug?: string | null
  project: { id: string; name: string; channelRoot: boolean } | null
}

/**
 * Keep duplicate room names distinguishable in copied tool links. A direct chat
 * belongs to its people: its row sits in the team's home project, which a guest
 * may not be in, so that project is never named.
 */
export const channelOwningProject = (channel: ChannelReferenceSource): ChannelReferenceSource['project'] =>
  channel.project && !channel.project.channelRoot && channel.type !== 'dm' ? channel.project : null

export const qualifiedChannelLabel = (channel: ChannelReferenceSource): string => {
  const project = channelOwningProject(channel)
  return project ? `${project.name}/${channel.label}` : channel.label
}
