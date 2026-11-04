import { Demo } from '../demos'
import { accountUrl, contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'

const setupUrl = new URL('/admin/site-agents', accountUrl).href

// Digital employees: a Nessie agent inside the software a company already
// has. One snippet in an existing web application or admin panel, and the
// agent works on the page beside the person using it. The technical setup
// lives on /site-agents; this page is the product.

export const EmployeesPage = () => {
  const copy = useCopy('employees')
  return (
    <>
      <p>{copy.intro}</p>

      <h2 id="how">{copy.how.title}</h2>
      <ul>
        {copy.how.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'channel', ...copy.how.demo }} />
      </div>

      <h2 id="team">{copy.team.title}</h2>
      <p>{copy.team.text}</p>

      <h2 id="suite">{copy.suite.title}</h2>
      <p>
        <Rich
          tags={linkTags({
            clinic: '/industries/clinics',
            crm: '/crm',
            estateAgents: '/industries/estate-agents',
            restaurant: '/industries/restaurants',
            sales: '/sales',
          })}
          text={copy.suite.text}
        />
      </p>

      <h2 id="start">{copy.start.title}</h2>
      <p><Rich tags={linkTags({ siteAgents: '/site-agents' })} text={copy.start.text} /></p>
      <p>
        <Button href={setupUrl}>{copy.start.setUp}</Button>{' '}
        <Button ghost href={contactUrl}>{copy.start.talk}</Button>
      </p>
    </>
  )
}
