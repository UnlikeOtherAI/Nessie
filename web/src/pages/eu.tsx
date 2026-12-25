// Where Nessie is built, where it runs, and what it holds. This page describes
// architecture and choices that are true in the source today. It deliberately
// makes no compliance claim, and where a fact could not be established from the
// repository it shows a dashed gap rather than a reassuring sentence.
import { useCopy } from '../i18n/catalog'
import { emailTag, linkTags } from '../i18n/link-tags'
import { contactEmail, selfHostHref } from '../home/content'
import { Rich } from '../i18n/rich'

export const EuPage = () => {
  const copy = useCopy('eu')
  const { holds } = copy
  const tags = { ...linkTags({ installation: selfHostHref, privacy: '/privacy' }), ...emailTag(contactEmail) }
  return (
    <>
      <h2>{copy.builder.title}</h2>
      <p><Rich text={copy.builder.company} /></p>
      <p><Rich tags={tags} text={copy.builder.notCompliance} /></p>

      <h2>{copy.hosted.title}</h2>
      <p><Rich text={copy.hosted.text} /></p>
      <p className="n-placeholder">{copy.hosted.gap}</p>

      <h2>{copy.selfHosting.title}</h2>
      <p><Rich tags={tags} text={copy.selfHosting.setting} /></p>
      <p><Rich tags={tags} text={copy.selfHosting.structure} /></p>

      <h2>{holds.title}</h2>

      <h3>{holds.identity.title}</h3>
      <p><Rich text={holds.identity.provider} /></p>
      <p><Rich text={holds.identity.users} /></p>
      <p><Rich text={holds.identity.structure} /></p>
      <p><Rich text={holds.identity.mirrors} /></p>

      <h3>{holds.commercial.title}</h3>
      <p>{holds.commercial.text}</p>

      <h3>{holds.secrets.title}</h3>
      <p><Rich text={holds.secrets.vault} /></p>
      <p>{holds.secrets.sealed}</p>
      <p><Rich text={holds.secrets.models} /></p>
      <p className="n-placeholder">{holds.secrets.gap}</p>

      <h2>{copy.isolation.title}</h2>
      <p><Rich text={copy.isolation.design} /></p>
      <p><Rich text={copy.isolation.suite} /></p>
      <p><Rich text={copy.isolation.mechanism} /></p>

      <h2>{copy.audit.title}</h2>
      <p>{copy.audit.recorded}</p>
      <p><Rich text={copy.audit.chained} /></p>
      <p><Rich text={copy.audit.qualifications} /></p>

      <h2>{copy.ledger.title}</h2>
      <p>{copy.ledger.recorded}</p>
      <p>{copy.ledger.telemetry}</p>

      <h2>{copy.thirdParties.title}</h2>
      <p>{copy.thirdParties.fixed}</p>
      <p>{copy.thirdParties.off}</p>
      <ul>
        <li><Rich text={copy.thirdParties.mailboxes} /></li>
        <li><Rich text={copy.thirdParties.voice} /></li>
      </ul>
      <p>{copy.thirdParties.headers}</p>
      <p>{copy.thirdParties.providers}</p>

      <h2>{copy.yourself.title}</h2>
      <p>{copy.yourself.choices}</p>
      <p><Rich tags={tags} text={copy.yourself.point} /></p>
    </>
  )
}
