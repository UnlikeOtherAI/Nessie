import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { contactEmail, repositoryUrl } from './content'

const links = (fullPage: boolean) => linkTags({
  licence: `mailto:${contactEmail}?subject=Nessie%20commercial%20licence`,
  terms: fullPage ? `${repositoryUrl}/blob/main/LICENSE` : '/licence',
})

/** The licence page uses the eligibility sentence as its lede. */
export function SelfHostingTerms({ fullPage = false }: { fullPage?: boolean }) {
  const tags = links(fullPage)
  const copy = useCopy('common').hosting
  return (
    <>
      {!fullPage && <p>{copy.free}</p>}
      <p>{copy.included}</p>
      <p><Rich tags={tags} text={copy.commercial} /></p>
      <p><Rich tags={tags} text={copy.terms} /></p>
    </>
  )
}
