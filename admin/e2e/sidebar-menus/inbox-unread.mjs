// What Channels › Inbox is told is unread, worked out from the channels that
// hold it as `listChannelsInboxUnread` does (api/src/services/
// unread-direct-messages.ts): a direct message stands under Direct, a
// project's channel under its project, and a room of no project under Shared.
import { ChannelsInboxUnreadResponseSchema } from '@nessie/schemas'

const sum = (rows) => rows.reduce((total, row) => total + row.unreadCount, 0)

export const inboxUnread = ({ channels, projects, threadsUnreadTotal, unreadMessages }) => {
  const groups = { direct: [], projects: new Map(), shared: [] }
  for (const item of unreadMessages) {
    const room = channels.find((channel) => channel.id === item.channelId)
    const row = {
      channelId: item.channelId, label: item.channelLabel, preview: item.latestMessage.content,
      unreadCount: item.unreadCount, lastMessageAt: item.latestMessage.createdAt, href: item.href,
    }
    const project = room.scope === 'standalone' ? undefined : projects.find(({ id }) => id === room.projectId)
    if (room.type === 'dm') groups.direct.push(row)
    else if (!project) groups.shared.push(row)
    else groups.projects.set(project, [...groups.projects.get(project) ?? [], row])
  }
  const inProjects = [...groups.projects].map(([project, rows]) => ({
    projectId: project.id, name: project.name, icon: project.avatarEmoji, pictureUrl: null,
    unreadCount: sum(rows), channels: rows,
  }))
  return ChannelsInboxUnreadResponseSchema.parse({
    projects: inProjects, direct: groups.direct, shared: groups.shared,
    projectsUnreadTotal: sum(inProjects), directUnreadTotal: sum(groups.direct),
    sharedUnreadTotal: sum(groups.shared), threadsUnreadTotal,
  })
}
