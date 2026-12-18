import { useAuthedObjectUrl } from '../../hooks/useAuthedFile'
import { IdentityTile } from '../primitives/IdentityTile'
import { PROJECT_FOLDER_PATH } from '../../lib/project-icon-geometry'

type ProjectAvatarProps = {
  avatarAttachmentId?: string | null
  avatarEmoji?: string | null
  className?: string
  size?: number
  navigation?: boolean
  /**
   * A security project: always the warning triangle, whatever picture or emoji
   * the project has, so nobody opens it without knowing what it holds.
   */
  security?: boolean
  token: string | null
}

/** A yield sign with an exclamation mark, in the warning colour on every theme. */
const SecurityMark = ({ size, navigation }: { size: number; navigation?: boolean }) => (
  <svg
    className="shrink-0 text-[color:var(--warning)]"
    data-icon="security-project"
    fill="none"
    height={Math.round(size * (navigation ? 1 : 0.72))}
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.8"
    viewBox="0 0 24 24"
    width={Math.round(size * (navigation ? 1 : 0.72))}
  >
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
)

const FolderMark = ({ size, navigation }: { size: number; navigation?: boolean }) => (
  <svg
    className={navigation ? 'shrink-0' : 'shrink-0 text-[color:var(--tx3)]'}
    fill="none"
    height={Math.round(size * (navigation ? 1 : 0.72))}
    data-icon="folder"
    stroke="currentColor"
    strokeWidth="1.8"
    viewBox="0 0 24 24"
    width={Math.round(size * (navigation ? 1 : 0.72))}
  >
    <path
      d={PROJECT_FOLDER_PATH}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/**
 * Shows a project picture when set, otherwise its emoji or folder marker;
 * a security project's warning triangle instead of all three.
 */
export const ProjectAvatar = ({
  avatarAttachmentId,
  avatarEmoji,
  className,
  size = 32,
  navigation = false,
  security = false,
  token,
}: ProjectAvatarProps) => {
  const imageUrl = useAuthedObjectUrl(avatarAttachmentId ?? null, token)

  return (
    <IdentityTile
      className={className}
      background={security && !navigation ? 'var(--warning-soft)' : undefined}
      fallback={
        security
          ? { kind: 'icon', icon: <SecurityMark navigation={navigation} size={size} /> }
          : avatarEmoji
          ? { kind: 'glyph', glyph: avatarEmoji }
          : { kind: 'icon', icon: <FolderMark navigation={navigation} size={size} /> }
      }
      imageUrl={avatarAttachmentId && !security ? imageUrl : null}
      label=""
      size={size}
      style={navigation ? { fontSize: Math.round(size * 0.8) } : undefined}
    />
  )
}
