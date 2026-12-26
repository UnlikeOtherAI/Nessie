import { accountUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'

const setupUrl = new URL('/admin/site-agents', accountUrl).href
const guideTags = linkTags({ guide: '/docs/site-agents' })

/** Product explanation; setup and payment remain inside the selected Nessie team. */
export const SiteAgentsPage = () => {
  const copy = useCopy('siteAgents')
  return (
    <>
      <h2>{copy.product.title}</h2>
      <p>{copy.product.text}</p>

      <h2>{copy.can.title}</h2>
      <p>{copy.can.inspect}</p>
      <p>{copy.can.teach}</p>

      <h2>{copy.pays.title}</h2>
      <p>{copy.pays.signIn}</p>
      <p>{copy.pays.frame}</p>

      <h2>{copy.start.title}</h2>
      <p>{copy.start.text}</p>
      <p><Rich tags={guideTags} text={copy.start.guide} /></p>
      <p><Button href={setupUrl}>{copy.start.setUp}</Button></p>
    </>
  )
}
