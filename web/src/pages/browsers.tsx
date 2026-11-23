import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { BrowserReach } from './area-visuals/browser-reach'
import { DocVideo } from './doc-media'

// Agents use a browser like anyone else. Most of the software a business runs
// on has no connector and was never built for agents; a browser signed in
// once by a person reaches all of it. The mechanics named here are the ones
// in docs/standards/browser-control.md: a cloud or local browser, the team's
// saved sign-in, secure entry, take-over, and approval before a new site. The
// video is the browser guide's (/docs/browsers), and so are its words.

export const BrowsersPage = () => {
  const copy = useCopy('browsers')
  const guide = useCopy('browsersGuide')
  return (
    <>
      <p className="n-prose-fork"><Rich tags={linkTags({ marketing: '/marketing' })} text={copy.area} /></p>
      <p>{copy.intro}</p>

      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'browser', site: 'yourbookings.example', ...copy.bookingsDemo } as DemoSpec} />
      </div>

      <h2 id="where">{copy.where.title}</h2>
      <p>{copy.where.text}</p>
      <BrowserReach />

      <h2 id="sign-in">{copy.signIn.title}</h2>
      <ul>
        {copy.signIn.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <h2 id="control">{copy.control.title}</h2>
      <p>{copy.control.text}</p>
      <DocVideo
        caption={guide.window.videoCaption}
        height={1000}
        label={guide.window.videoLabel}
        poster="/media/browsers/browser-pip-poster.webp"
        src="/media/browsers/browser-pip.mp4"
        width={1600}
      />
      <p><Rich tags={linkTags({ guide: '/docs/browsers' })} text={copy.control.guide} /></p>

      <h2 id="jobs">{copy.jobs.title}</h2>
      <ul>
        {copy.jobs.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <div className="n-prose-demo">
        <Demo index={1} spec={{ kind: 'browser', site: 'yoursupplier.example', ...copy.supplierDemo } as DemoSpec} />
      </div>

      <h2 id="connectors">{copy.connectors.title}</h2>
      <p><Rich tags={linkTags({ employees: '/employees' })} text={copy.connectors.text} /></p>
      <p>
        <Rich
          tags={linkTags({
            architects: '/industries/architects',
            escapeRoom: '/industries/escape-rooms',
            restaurant: '/industries/restaurants',
            shop: '/industries/shops',
          })}
          text={copy.connectors.see}
        />
      </p>
      <p><Button href={contactUrl}>{copy.connectors.cta}</Button></p>
    </>
  )
}
