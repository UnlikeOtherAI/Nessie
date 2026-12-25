import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type FamPersonColour = 'orange' | 'blue' | 'green' | 'violet' | 'pink' | 'sun' | 'family'

/** Joins class names, leaving out what is not there. */
export const classes = (...names: (string | false | undefined)[]): string => names.filter(Boolean).join(' ')

/** A data attribute that is either there or not. */
export const flag = (on: boolean | undefined): '' | undefined => (on ? '' : undefined)

/** A screen's top: a quiet line, the title, and what stands at its end. */
export const FamHeader = ({ children, eyebrow, title }: { children?: ReactNode; eyebrow?: string; title: string }) => (
  <header className="fam-header">
    <div className="fam-header-words">
      {eyebrow ? <p className="fam-eyebrow">{eyebrow}</p> : null}
      <h1 className="fam-title">{title}</h1>
    </div>
    {children}
  </header>
)

/** A part of a screen under its heading. It has no box: space sets it apart. */
export const FamSection = ({ action, children, className, title }: {
  action?: ReactNode
  children?: ReactNode
  className?: string
  title?: string
}) => (
  <section className={classes('fam-section', className)}>
    {title || action ? (
      <div className="fam-section-head">
        <h2 className="fam-section-title">{title}</h2>
        {action}
      </div>
    ) : null}
    {children}
  </section>
)

type Press = ButtonHTMLAttributes<HTMLButtonElement>

/** A word that leads somewhere. */
export const FamLink = ({ className, type = 'button', ...rest }: Press) => (
  <button className={classes('fam-link', className)} type={type} {...rest} />
)

/**
 * `primary` is the one thing a screen is for, `strong` answers a request in a
 * row, `quiet` stands beside either, `danger` removes.
 */
export const FamButton = ({ className, size = 'regular', tone = 'primary', type = 'button', ...rest }: Press & {
  size?: 'regular' | 'compact'
  tone?: 'primary' | 'strong' | 'quiet' | 'danger'
}) => <button className={classes('fam-button', className)} data-size={size} data-tone={tone} type={type} {...rest} />

/** An icon that can be pressed. Its name is its `aria-label`. */
export const FamRoundButton = ({ className, tone = 'plain', type = 'button', ...rest }: Press & {
  'aria-label': string
  tone?: 'plain' | 'soft' | 'action'
}) => <button className={classes('fam-round', className)} data-tone={tone} title={rest['aria-label']} type={type} {...rest} />

export type FamPerson = {
  colour: FamPersonColour
  /** The letters shown while there is no picture. */
  initials: string
  key: string
  /** Their picture, or an icon for the whole family. */
  picture?: ReactNode
}

export type FamDiscSize = 'small' | 'regular' | 'large' | 'hero'

/** One person in their colour. The name is said by whatever the disc stands in. */
export const FamDisc = ({ person, size = 'regular' }: { person: FamPerson; size?: FamDiscSize }) => (
  <span aria-hidden="true" className="fam-disc" data-person-colour={person.colour} data-size={size}>
    {person.picture ?? person.initials}
  </span>
)

/** The people something is for, the first on the left; past `most` the rest are a number. */
export const FamPeople = ({ most = 3, people, size }: {
  most?: number
  people: readonly FamPerson[]
  size?: FamDiscSize
}) => (
  <span aria-hidden="true" className="fam-people">
    {people.slice(0, most).map((person) => <FamDisc key={person.key} person={person} size={size} />)}
    {people.length > most ? (
      <FamDisc person={{ colour: 'family', initials: `+${people.length - most}`, key: 'more' }} size={size} />
    ) : null}
  </span>
)

/** Something to know, and the one thing to do about it. */
export const FamNotice = ({ action, children, className, icon, note, tone = 'plain', ...rest }: {
  action?: ReactNode
  children: ReactNode
  className?: string
  icon?: ReactNode
  note?: ReactNode
  role?: 'alert' | 'status'
  tone?: 'plain' | 'info' | 'alert' | 'good' | 'danger'
}) => (
  <div className={classes('fam-notice', className)} data-tone={tone} {...rest}>
    {icon}
    <div className="fam-notice-words">
      <b>{children}</b>
      {note ? <small>{note}</small> : null}
    </div>
    {action}
  </div>
)

/** How far along something is, from 0 to 1. The words beside it say it too. */
export const FamProgress = ({ part }: { part: number }) => (
  <div aria-hidden="true" className="fam-progress">
    <i style={{ width: `${Math.round(Math.min(Math.max(part, 0), 1) * 100)}%` }} />
  </div>
)

/** How much is new. Nothing is drawn for zero. */
export const FamBadge = ({ count }: { count: number }) => (
  count > 0 ? <span aria-hidden="true" className="fam-badge">{count > 99 ? '99+' : count}</span> : null
)

/** Nothing here yet: what would be, and the way to start. */
export const FamEmpty = ({ action, children, picture, title }: {
  action?: ReactNode
  children?: ReactNode
  picture?: ReactNode
  title?: string
}) => (
  <div className="fam-empty">
    {picture}
    {title ? <h2 className="fam-empty-title">{title}</h2> : null}
    {children ? <p className="fam-quiet">{children}</p> : null}
    {action}
  </div>
)
