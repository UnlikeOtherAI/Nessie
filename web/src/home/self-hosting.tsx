import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { contactEmail, repositoryUrl } from './content'

const links = linkTags({
  licence: `mailto:${contactEmail}?subject=Nessie%20commercial%20licence`,
  terms: `${repositoryUrl}/blob/main/LICENSE`,
})

/** Keep pricing and the installation guide on the same licence summary. */
export function SelfHostingTerms() {
  const copy = useCopy('common').hosting
  return (
    <>
      <p>{copy.free}</p>
      <p>{copy.included}</p>
      <p><Rich tags={links} text={copy.commercial} /></p>
      <p><Rich tags={links} text={copy.terms} /></p>
    </>
  )
}
