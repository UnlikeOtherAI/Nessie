import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'

/**
 * The one sentence that closes every page about a part of the Software
 * Factory (boards, Dev, triggers, computers…) and leads to the whole. Guides
 * lead to the guide; an article leads to the article.
 */
export const FactoryLink = ({ to = '/docs/software-factory' }: { to?: '/docs/software-factory' | '/software-factory' }) => (
  <p><Rich tags={linkTags({ factory: to })} text={useCopy('common').softwareFactoryLink} /></p>
)
