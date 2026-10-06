import { Icon, type IconName } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'

// The same capabilities the run launcher offers, in the words a first-time
// reader used when asked what they thought each one meant.
const CAN_DO: ReadonlyArray<{ icon: IconName; text: string }> = [
  { icon: 'folder', text: 'Read files in the folders you share' },
  { icon: 'pencilLine', text: 'Edit a copy of a folder, which you approve before the real files change' },
  { icon: 'play', text: 'Run the programs you allow' },
  { icon: 'eye', text: 'Use the websites you allow, in a browser of its own' },
  { icon: 'code', text: 'Run coding assistants (Claude Code, Codex) that you can watch' },
  { icon: 'apps', text: 'Use apps on that computer that you allow' },
]

type ComputersHelpRailProps = {
  guideHref: string
  onToggle: (open: boolean) => void
  open: boolean
}

/**
 * The side column: what a computer is for, who decides what it may do, how it
 * connects, what the status words mean. Open by default and folded to one
 * button by the reader, because a person on their fifth computer does not
 * need it and a person on their first does.
 */
export const ComputersHelpRail = ({ guideHref, onToggle, open }: ComputersHelpRailProps) => {
  if (!open) {
    return (
      <aside className="lg:border-l lg:border-[color:var(--sep)] lg:pl-4">
        <button aria-expanded={false} className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
          onClick={() => onToggle(true)} type="button">
          <Icon name="circleHelp" size="sm" />
          Help
        </button>
      </aside>
    )
  }
  return (
    <aside aria-labelledby="computers-help-heading"
      className="grid content-start gap-6 lg:border-l lg:border-[color:var(--sep)] lg:pl-8">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel as="h2" id="computers-help-heading" size="sm">Help</SectionLabel>
        <button aria-expanded aria-label="Hide help" className="admin-button admin-button-secondary !px-2 !py-1"
          onClick={() => onToggle(false)} type="button">
          <Icon name="x" size="sm" />
        </button>
      </div>
      <div className="grid gap-3">
        <SectionLabel as="div" size="sm">What agents can do on a computer</SectionLabel>
        <ul className="grid gap-2.5">
          {CAN_DO.map((item) => (
            <li className="flex items-start gap-2.5 text-sm text-[color:var(--tx2)]" key={item.icon}>
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay-weak)]
                text-[color:var(--tx3)]">
                <Icon name={item.icon} size="sm" />
              </span>
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-2">
        <SectionLabel as="div" size="sm">Who decides</SectionLabel>
        <p className="text-sm text-[color:var(--tx2)]">
          You do, on the computer: which folders, programs and websites agents may use is set in Nessie Computer on
          that machine, and only there. Here you choose which agents and which people may use the computer at all.
        </p>
      </div>
      <div className="grid gap-2">
        <SectionLabel as="div" size="sm">How it connects</SectionLabel>
        <p className="text-sm text-[color:var(--tx2)]">
          Your computer connects out to Nessie; nothing can reach into it. Turn it off or disconnect it at any time,
          on the computer or from here.
        </p>
      </div>
      <div className="grid gap-2">
        <SectionLabel as="div" size="sm">What the words mean</SectionLabel>
        <dl className="grid gap-1.5 text-sm text-[color:var(--tx2)]">
          <div><dt className="inline font-medium text-[color:var(--tx)]">Online</dt> <dd className="inline">— connected, agents can use it now.</dd></div>
          <div><dt className="inline font-medium text-[color:var(--tx)]">Offline</dt> <dd className="inline">— asleep or Nessie Computer is not running; work waits.</dd></div>
          <div><dt className="inline font-medium text-[color:var(--tx)]">Turned off</dt> <dd className="inline">— paused here in Nessie until someone turns it back on.</dd></div>
        </dl>
      </div>
      <a className="inline-flex items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline" href={guideHref}
        rel="noreferrer" target="_blank">
        Read the full guide
        <Icon name="arrowUpRight" size="sm" />
      </a>
    </aside>
  )
}
