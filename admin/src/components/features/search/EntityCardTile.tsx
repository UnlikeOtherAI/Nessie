import { KINDS, type AgentAvatarBackgroundColor, type EntityVisual, type ObjectKind } from '@nessie/schemas'

import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { userAvatarInitials } from '../../../lib/avatar'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { IdentityTile } from '../../primitives/IdentityTile'
import { Icon } from '../../primitives/icons'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { ProjectAvatar } from '../../shared/ProjectAvatar'
import { TaskTypeMark } from '../../shared/TaskTypeMark'
import { UserAvatar } from '../../shared/UserAvatar'

const AppSearchTile = ({ iconUrl, size, title }: { iconUrl: string | null; size: number; title: string }) => {
  const { token } = useAuthSession()
  const imageUrl = useAuthedObjectUrlFromPath(iconUrl, token)
  return (
    <IdentityTile
      background="var(--panel-soft)"
      border
      color="var(--tx2)"
      fallback={{ kind: 'initials', text: userAvatarInitials(title) }}
      fit="contain"
      imageUrl={imageUrl}
      label={title}
      pad={2}
      size={size}
    />
  )
}

/** The card's own visual when its owner sent one, otherwise the `KINDS` icon on the shared tile. */
export const EntityCardTile = ({
  id,
  kind,
  size = 32,
  title,
  visual,
}: {
  id: string
  kind: ObjectKind
  size?: number
  title: string
  visual: EntityVisual | null
}) => {
  const { token } = useAuthSession()

  if (visual?.type === 'agent') {
    return (
      <AgentAvatar
        agent={{
          id,
          name: title,
          avatarAttachmentId: visual.avatarAttachmentId,
          avatarBackgroundColor: (visual.avatarBackgroundColor ?? undefined) as AgentAvatarBackgroundColor | undefined,
          personalAssistantPrincipalId: visual.personalAssistantPrincipalId ?? undefined,
          retired: visual.retired,
          role: visual.role ?? undefined,
        }}
        size={size}
        token={token}
      />
    )
  }
  if (visual?.type === 'person') {
    return (
      <UserAvatar
        avatarAttachmentId={visual.avatarAttachmentId ?? undefined}
        avatarUrl={visual.avatarUrl ?? undefined}
        displayName={title}
        size={size}
        token={token}
        userId={id}
      />
    )
  }
  if (visual?.type === 'project') {
    return (
      <ProjectAvatar
        avatarAttachmentId={visual.avatarAttachmentId}
        avatarEmoji={visual.avatarEmoji}
        size={size}
        token={token}
      />
    )
  }
  if (visual?.type === 'app') {
    return <AppSearchTile iconUrl={visual.iconUrl} size={size} title={title} />
  }
  if (visual?.type === 'ticket_type') {
    return <TaskTypeMark type={visual.taskType} />
  }

  const locked = visual?.type === 'room' && visual.visibility === 'protected'
  return (
    <IdentityTile
      background="var(--overlay-weak)"
      color="var(--tx2)"
      fallback={{
        kind: 'icon',
        icon: <Icon name={locked ? 'lock' : KINDS[kind].icon} size={size >= 32 ? 'md' : 'sm'} />,
      }}
      imageUrl={null}
      label=""
      size={size}
    />
  )
}
