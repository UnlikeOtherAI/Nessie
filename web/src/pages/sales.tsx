import { SalesScene } from '@nessie/sign-in-surface'
import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { SceneCopy } from '../i18n/scene-copy'
import { SalesDay } from './area-visuals/sales-day'
import { GuideFigure } from './guide-section'

// The sales department: the argument that agents doing the legwork does not
// only save a salary, it raises conversions, because the people you already
// have spend their whole day on warm leads. Every claim here names the
// mechanism behind it on the CRM page or an industry page.

/** The Outbox, as the Clients guides show it: where every prepared message waits for a person. */
const outbox = { height: 800, src: '/media/crm/outbox.webp', width: 1280 }

export const SalesPage = () => {
  const copy = useCopy('sales')
  return (
    <>
      {/* This article is how a team runs the work itself. Someone who would rather have it run with them
          is told so before the detail starts, not after it. */}
      <p className="n-prose-fork">
        <Rich tags={linkTags({ newBusiness: '/new-business' })} text={copy.managed} />
      </p>
      {copy.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      <SalesDay />

      <h2 id="legwork">{copy.legwork.title}</h2>
      <ul>
        {copy.legwork.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <div className="n-case-scene">
        <SceneCopy><SalesScene playing /></SceneCopy>
      </div>

      <h2 id="research">{copy.research.title}</h2>
      <p><Rich tags={linkTags({ browsers: '/browsers' })} text={copy.research.text} /></p>
      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'watch', ...copy.research.demo } as DemoSpec} />
      </div>

      <h2 id="people">{copy.people.title}</h2>
      <p>{copy.people.text}</p>
      <ul>
        {copy.people.items.map((item) => <li key={item}>{item}</li>)}
      </ul>

      <h2 id="first-research-agent">{copy.setup.title}</h2>
      <p>{copy.setup.text}</p>
      <ol>{copy.setup.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <GuideFigure copy={copy.setup.figure} picture={outbox} />
      <p><Rich tags={linkTags({ guide: '/docs/sales-agent' })} text={copy.setup.guide} /></p>

      <h2 id="see">{copy.see.title}</h2>
      <p>
        <Rich
          tags={linkTags({
            architects: '/industries/architects',
            brewery: '/industries/breweries',
            builders: '/industries/builders',
            crm: '/crm',
            recruiters: '/industries/recruiters',
          })}
          text={copy.see.text}
        />
      </p>
      <p><Button href={contactUrl}>{copy.see.cta}</Button></p>
    </>
  )
}
