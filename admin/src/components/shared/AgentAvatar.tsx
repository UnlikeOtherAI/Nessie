import { fallbackAgentBackgroundColor } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useAuthedObjectUrl } from '../../hooks/useAuthedFile'
import { useAgentIdentity } from '../../providers/AgentIdentityProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { IdentityTile } from '../primitives/IdentityTile'
import { getAgentGlyph, type AgentIdentity } from '../../lib/agent-identity'

export type { AgentIdentity } from '../../lib/agent-identity'
export { getAgentGlyph } from '../../lib/agent-identity'

/** Retained name for the many call sites that already import it. */
export type AgentAvatarSource = AgentIdentity

type AgentAvatarProps = {
  /** Whatever the call site already holds. May be partial, or absent. */
  agent?: AgentAvatarSource | null
  /** Resolves the agent through the identity directory when no record is held. */
  agentId?: string | null
  className?: string
  muted?: boolean
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number
  token: string | null
}

const NAMED_SIZES = {
  xs: 24,
  sm: 32,
  md: 36,
  lg: 46,
  xl: 96,
} as const

export const agentAvatarPx = (size: NonNullable<AgentAvatarProps['size']>): number =>
  typeof size === 'number' ? size : NAMED_SIZES[size]

/**
 * An agent's picture, on every surface.
 *
 * The call site hands in whatever it holds — a full `AgentRecord`, a partial
 * projection, or only an id — and the agent identity directory upgrades it.
 * That upgrade is the point: a surface that knew only an id used to render the
 * `⚡` placeholder, so the Personal Assistant appeared as a bolt in a thread
 * panel while its real portrait sat in the sidebar.
 */
export const AgentAvatar = ({
  agent,
  agentId,
  className,
  muted = false,
  size = 'md',
  token,
}: AgentAvatarProps) => {
  const { t } = useTranslation('common')
  const resolvedId = agentId ?? agent?.id ?? null
  const viewerId = useOptionalAuthSession()?.me?.user.id
  const otherAssistant = agent?.personalAssistantPrincipalId !== undefined
    && agent.personalAssistantPrincipalId !== viewerId
  const directoryEntry = useAgentIdentity(otherAssistant ? null : resolvedId)
  // The directory wins on the picture, the caller wins on the label: a call
  // site naming an agent (a product assistant's display label, a PA presence's
  // display name) is stating what this surface should call it.
  const identity: AgentIdentity | null = directoryEntry?.retired ? directoryEntry : directoryEntry
    ? { ...directoryEntry, name: agent?.name ?? directoryEntry.name, role: agent?.role ?? directoryEntry.role }
    : agent ?? null
  const attachmentId = otherAssistant ? null : identity?.avatarAttachmentId ?? null
  const objectUrl = useAuthedObjectUrl(attachmentId, token)
  const dimension = agentAvatarPx(size)

  return (
    <IdentityTile
      // An interface may stand every agent on one colour of its own (the family's `--agent-tile`).
      background={`var(--agent-tile, ${identity?.avatarBackgroundColor ?? fallbackAgentBackgroundColor(resolvedId)})`}
      className={className}
      fallback={{ kind: 'glyph', glyph: getAgentGlyph(identity) }}
      imageUrl={attachmentId ? objectUrl : null}
      label={identity?.name ? t('agentAvatarNamed', { name: identity.name }) : t('agentAvatar')}
      muted={muted}
      size={dimension}
    />
  )
}
