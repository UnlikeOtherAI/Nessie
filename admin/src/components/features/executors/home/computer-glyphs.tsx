import { faApple, faLinux, faWindows } from '@fortawesome/free-brands-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Icon } from '../../../primitives/icons'
import type { ComputerOs } from './computers-home-model'

const OS_ICONS = { linux: faLinux, macos: faApple, windows: faWindows } as const

/**
 * The platform's own mark, used wherever a computer is named; a plain
 * computer before the machine has said which platform it is.
 */
export const OsGlyph = ({ className, os }: { className?: string; os: ComputerOs | null | undefined }) => (
  os ? <FontAwesomeIcon aria-hidden className={className} icon={OS_ICONS[os]} />
    : <span aria-hidden className={`inline-flex items-center justify-center ${className ?? ''}`}>
      <Icon name="computer" size="md" />
    </span>
)

/**
 * The Nessie Computer app icon — the one with the plus — as it sits on a
 * desktop. One picture for every platform; the window around it is what says
 * Mac or Windows. It is deliberately not the Nessie app's "N": the two are
 * different apps, and the page has to make that visible.
 */
export const NessieComputerIcon = ({ shape = 'squircle', size = 72 }: {
  shape?: 'square' | 'squircle'
  size?: number
}) => (
  <img
    alt=""
    className={`${shape === 'squircle' ? 'rounded-[22%]' : 'rounded-md'} shadow-md`}
    draggable={false}
    height={size}
    src="/nessie-computer-icon.png"
    width={size}
  />
)
