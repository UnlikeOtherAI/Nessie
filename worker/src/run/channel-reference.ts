/** The actual owning project, never the project's team's legacy carrier. */
export const channelReferenceProjectSelect = {
  project: { select: { id: true, name: true, channelRoot: true } },
} as const

export type ChannelReferenceSource = {
  label: string
  slug?: string | null
  project: { id: string; name: string; channelRoot: boolean } | null
}

/** Keep duplicate room names distinguishable in copied tool links. */
export const qualifiedChannelLabel = (channel: ChannelReferenceSource): string =>
  channel.project ? `${channel.project.name}/${channel.label}` : channel.label
