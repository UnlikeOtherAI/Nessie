// /help on family.nessie.works: how Nessie Family works, for a parent who has
// never seen it. The words are the `familyHelp` catalog and name the family
// app's own labels; the order and the stable English heading ids live here.
// Its styles are `help.css`, loaded with the site's other styles in `main.tsx`.

import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { FamilyShell } from './chrome'

type Section = { id: string; key: keyof Catalogs['familyHelp']['sections'] }

const sections: Section[] = [
  { id: 'starting', key: 'starting' },
  { id: 'who-is-in-a-family', key: 'who' },
  { id: 'what-parents-can-see', key: 'parents' },
  { id: 'about-helpers', key: 'helpers' },
  { id: 'chat', key: 'chat' },
  { id: 'lists', key: 'lists' },
  { id: 'calendar', key: 'calendar' },
  { id: 'notes', key: 'notes' },
  { id: 'the-safe', key: 'safe' },
  { id: 'keeping-children-safe', key: 'safety' },
  { id: 'me', key: 'me' },
  { id: 'nessie-at-work', key: 'apps' },
  { id: 'plans', key: 'plans' },
]

const tags = linkTags({ price: '/#price' })

type Words = { title: string; text?: string[]; steps?: string[]; items?: string[]; after?: string[] }

const Paragraphs = ({ texts }: { texts?: string[] | undefined }) => (
  <>{texts?.map((text) => <p key={text}><Rich tags={tags} text={text} /></p>)}</>
)

const HelpSection = ({ id, words }: { id: string; words: Words }) => (
  <section aria-labelledby={id} className="f-help-section">
    <h2 id={id}>{words.title}</h2>
    <Paragraphs texts={words.text} />
    {words.steps ? <ol>{words.steps.map((step) => <li key={step}><Rich tags={tags} text={step} /></li>)}</ol> : null}
    {words.items ? <ul>{words.items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}</ul> : null}
    <Paragraphs texts={words.after} />
  </section>
)

export function FamilyHelp() {
  const copy = useCopy('familyHelp')
  return (
    <FamilyShell>
      <main className="f-help">
        <div className="f-container f-help-grid">
          <header className="f-help-head">
            <h1 className="f-h1">{copy.title}</h1>
            <p className="f-lede">{copy.lede}</p>
          </header>
          <nav aria-label={copy.contents} className="f-help-contents">
            <p>{copy.contents}</p>
            <ul>
              {sections.map(({ id, key }) => <li key={id}><a href={`#${id}`}>{copy.sections[key].title}</a></li>)}
            </ul>
          </nav>
          <div className="f-help-body">
            {sections.map(({ id, key }) => <HelpSection id={id} key={id} words={copy.sections[key]} />)}
          </div>
        </div>
      </main>
    </FamilyShell>
  )
}
