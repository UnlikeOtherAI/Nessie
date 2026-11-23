import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { AreaHero } from './area-visuals/area-hero'
import { MarketingWeek } from './area-visuals/marketing-week'
import { GuideFigure } from './guide-section'

// /marketing: the point is that agents have browsers, so they work in the
// social accounts and websites no connector reaches (/browsers has the
// mechanics). Beside it, what Clients sends: newsletters, outreach batches
// and the Outbox. What it does not do is said on the page: there is no native
// social connector or post scheduler, and Nessie generates no pictures. The
// screenshots and their words are the Clients guides'; the example week under
// the jobs list is drawn in code (area-visuals/marketing-week.tsx).

const crmShot = (name: string, height = 800) => ({ height, src: `/media/crm/${name}.webp`, width: 1280 })

const guide = (path: string) => linkTags({ guide: path })

export const MarketingPage = () => {
  const copy = useCopy('marketing')
  const newsletters = useCopy('docsNewsletters')
  const outreach = useCopy('docsOutreach')
  return (
    <>
      <AreaHero area="marketing" />
      <p>{copy.intro}</p>

      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'social', ...copy.socialDemo } as DemoSpec} />
      </div>

      <h2 id="browsers">{copy.browsers.title}</h2>
      <p>{copy.browsers.text}</p>
      <p><Rich tags={linkTags({ browsers: '/browsers' })} text={copy.browsers.link} /></p>

      <h2 id="jobs">{copy.jobs.title}</h2>
      <ul>
        {copy.jobs.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>
      <MarketingWeek />
      <p>{copy.jobs.after}</p>

      <h2 id="newsletters">{copy.newsletters.title}</h2>
      <p>{copy.newsletters.text}</p>
      <GuideFigure copy={newsletters.report.figure} picture={crmShot('newsletter-report')} />
      <p><Rich tags={guide('/docs/newsletters')} text={copy.newsletters.guide} /></p>

      <h2 id="outreach">{copy.outreach.title}</h2>
      <p>{copy.outreach.text}</p>
      <GuideFigure copy={outreach.outbox.figure} picture={crmShot('outbox')} />
      <p><Rich tags={guide('/docs/outreach')} text={copy.outreach.guide} /></p>

      <h2 id="contacts">{copy.lists.title}</h2>
      <p><Rich tags={linkTags({ crm: '/crm' })} text={copy.lists.text} /></p>

      <h2 id="control">{copy.control.title}</h2>
      <ul>
        {copy.control.items.map((item) => <li key={item}>{item}</li>)}
      </ul>

      <h2 id="get-started">{copy.start.title}</h2>
      <p>
        <Rich
          tags={linkTags({
            brewery: '/industries/breweries',
            restaurant: '/industries/restaurants',
            sales: '/sales',
            shop: '/industries/shops',
          })}
          text={copy.start.text}
        />
      </p>
      <p><Button href={contactUrl}>{copy.start.cta}</Button></p>
    </>
  )
}
