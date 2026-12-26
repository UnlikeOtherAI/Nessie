import type { FormEventHandler, ReactNode } from 'react'

import { classes, flag } from './parts'

/** The circle that says done or not. It is pressed through what it stands in. */
export const FamTick = ({ on }: { on: boolean }) => (
  <span aria-hidden="true" className="fam-tick" data-on={flag(on)}>
    <svg viewBox="0 0 16 16"><path d="M3.4 8.4 6.6 11.6 12.8 5" /></svg>
  </span>
)

/** One thing to do or to buy. The circle ticks it; the words open it. */
export const FamTickRow = ({ end, late, note, on, onOpen, onToggle, openLabel, tickLabel, title }: {
  end?: ReactNode
  late?: boolean
  note?: ReactNode
  on: boolean
  onOpen?: () => void
  onToggle?: () => void
  openLabel?: string
  tickLabel: string
  title: string
}) => {
  const words = (
    <>
      <span className="fam-tick-title">{title}</span>
      {note ? <span className="fam-tick-note" data-late={flag(late)}>{note}</span> : null}
    </>
  )
  return (
    <div className="fam-tick-row" data-done={flag(on)}>
      <button aria-checked={on} aria-label={tickLabel} className="fam-tick-press" disabled={!onToggle} onClick={onToggle}
        role="checkbox" type="button">
        <FamTick on={on} />
      </button>
      {onOpen ? (
        <button aria-label={openLabel} className="fam-press fam-tick-words" onClick={onOpen} type="button">{words}</button>
      ) : <span className="fam-tick-words">{words}</span>}
      {end}
    </div>
  )
}

/** The one field of a screen: its icon, the input, and round buttons at its end. */
export const FamField = ({ children, className, icon, onSubmit }: {
  children: ReactNode
  className?: string
  icon?: ReactNode
  onSubmit: FormEventHandler<HTMLFormElement>
}) => (
  <form className={classes('fam-field', className)} onSubmit={onSubmit}>
    {icon}
    {children}
  </form>
)

/** A row that opens something: a picture or an icon, a name, a line, and what is new. */
export const FamRow = ({ current, end, line, new: isNew, onOpen, picture, title, ...rest }: {
  current?: boolean
  'data-kind'?: string
  'data-testid'?: string
  end?: ReactNode
  line?: ReactNode
  new?: boolean
  onOpen: () => void
  picture?: ReactNode
  title: string
}) => (
  <button aria-current={current ? 'page' : undefined} className="fam-press fam-row" data-new={flag(isNew)} onClick={onOpen}
    type="button" {...rest}>
    {picture}
    <span className="fam-row-words">
      <span className="fam-row-title">{title}</span>
      {line ? <span className="fam-row-line">{line}</span> : null}
    </span>
    {end}
  </button>
)

/** An icon on a plain square, for a row that is not about a person. */
export const FamRowIcon = ({ children }: { children: ReactNode }) => (
  <span aria-hidden="true" className="fam-row-icon">{children}</span>
)

/** A helper: its picture, its name, and what it is for. */
export const FamHelperTile = ({ disabled, imageUrl, job, name, onOpen, ...rest }: {
  'data-testid'?: string
  disabled?: boolean
  imageUrl: string
  job?: string
  name: string
  onOpen: () => void
}) => (
  <button className="fam-press fam-helper" disabled={disabled} onClick={onOpen} type="button" {...rest}>
    <img alt="" src={imageUrl} />
    <span className="fam-helper-name">{name}</span>
    {job ? <span className="fam-helper-job">{job}</span> : null}
  </button>
)

/** A young child's job: the whole card ticks it. */
export const FamJobCard = ({ label, on, onToggle, title }: {
  label: string
  on: boolean
  onToggle: () => void
  title: string
}) => (
  <button aria-checked={on} aria-label={label} className="fam-press fam-job" data-done={flag(on)} onClick={onToggle}
    role="checkbox" type="button">
    <span>{title}</span>
    <FamTick on={on} />
  </button>
)
