import { faApple, faLinux, faWindows } from '@fortawesome/free-brands-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ComputerOs } from './computers-home-model'

const OS_ICONS = { linux: faLinux, macos: faApple, windows: faWindows } as const

/** The platform's own mark, used wherever a computer is named. */
export const OsGlyph = ({ className, os }: { className?: string; os: ComputerOs }) => (
  <FontAwesomeIcon aria-hidden className={className} icon={OS_ICONS[os]} />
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
