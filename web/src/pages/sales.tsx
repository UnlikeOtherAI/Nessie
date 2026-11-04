import { SalesScene } from '@nessie/sign-in-surface'
import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { SceneCopy } from '../i18n/scene-copy'

// The sales department: the argument that agents doing the legwork does not
// only save a salary, it raises conversions, because the people you already
// have spend their whole day on warm leads. Every claim here names the
// mechanism behind it on the CRM page or an industry page.

export const SalesPage = () => {
  const copy = useCopy('sales')
  return (
    <>
      {copy.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}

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
