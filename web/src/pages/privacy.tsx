// The prose of /privacy. The title, the lede, the route and every link to this
// page come from `registry.ts`; this file starts at <h2>. The words live in
// `locales/en-gb/privacy.json`.
//
// Every claim here is checkable in this repository — the identity mirror, the
// audit trail, the token ledger, the vaults, the cookie bar. Where a fact would
// have to be invented (registration numbers, retention periods, the full
// sub-processor list) it is an `n-placeholder`, hidden until verified; those
// notes are for the maintainers and stay in English here, and the sentence
// that replaces one goes in the catalog.
import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { BulletList, LegalText } from './legal-text'

const cookieTags = {
  licence: (children: ReactNode) => <a href="https://creativecommons.org/licenses/by-sa/4.0/">{children}</a>,
  maxmind: (children: ReactNode) => <a href="https://www.maxmind.com">{children}</a>,
}

const googleWorkspaceTags = {
  googlepolicy: (children: ReactNode) => (
    <a href="https://developers.google.com/terms/api-services-user-data-policy">{children}</a>
  ),
}

export const PrivacyPage = () => {
  const t = useCopy('privacy')
  return (
    <>
      <p>
        <LegalText text={t.draft} />
      </p>

      <h2>{t.forms.heading}</h2>
      <p>
        <LegalText text={t.forms.intro} />
      </p>
      <BulletList items={t.forms.items} />
      <p>
        <LegalText text={t.forms.caveat} />
      </p>

      <h2>{t.who.heading}</h2>
      <p>
        <LegalText text={t.who.company} />
      </p>
      <p className="n-placeholder">
        Missing: the company registration number (IČO) and the registered office address.
      </p>
      <p className="n-placeholder">
        Missing: whether a data protection officer has been appointed, and their contact details if so. Nobody is
        named as DPO today.
      </p>
      <p className="n-placeholder">
        Missing: the effective date of this policy.
      </p>

      <h2>{t.data.heading}</h2>

      <h3>{t.data.identity.heading}</h3>
      <p>
        <LegalText text={t.data.identity.sso} />
      </p>
      <p>
        <LegalText text={t.data.identity.mirror} />
      </p>
      <p>
        <LegalText text={t.data.identity.durable} />
      </p>

      <h3>{t.data.content.heading}</h3>
      <p>
        <LegalText text={t.data.content.body} />
      </p>

      <h3>{t.data.encountered.heading}</h3>
      <p>
        <LegalText text={t.data.encountered.intro} />
      </p>
      <p id="google-workspace">
        <LegalText tags={googleWorkspaceTags} text={t.data.encountered.googleWorkspace} />
      </p>
      <BulletList items={t.data.encountered.items} />

      <h3>{t.data.records.heading}</h3>
      <BulletList items={t.data.records.items} />

      <h3>{t.data.derived.heading}</h3>
      <p>
        <LegalText text={t.data.derived.body} />
      </p>

      <h3>{t.data.website.heading}</h3>
      <p>
        <LegalText text={t.data.website.body} />
      </p>

      <h2>{t.basis.heading}</h2>
      <table>
        <thead>
          <tr>
            <th>{t.basis.table.columns.why}</th>
            <th>{t.basis.table.columns.basis}</th>
          </tr>
        </thead>
        <tbody>
          {t.basis.table.rows.map((row) => (
            <tr key={row.why}>
              <td>{row.why}</td>
              <td>{row.basis}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <LegalText text={t.basis.controller} />
      </p>
      <p>
        <LegalText text={t.basis.noSale} />
      </p>

      <h2>{t.sharing.heading}</h2>

      <h3>{t.sharing.models.heading}</h3>
      <p>
        <LegalText text={t.sharing.models.leaves} />
      </p>
      <p>
        <LegalText text={t.sharing.models.which} />
      </p>
      <p>
        <LegalText text={t.sharing.models.providers} />
      </p>
      <p className="n-placeholder">
        Missing, and required before launch: the providers in each group, whether any of them may use traffic for
        training, and the date the regional choice is available in Admin.
      </p>

      <h3>{t.sharing.others.heading}</h3>
      <BulletList items={t.sharing.others.items} />
      <p className="n-placeholder">
        Missing: a proper sub-processor list — every processor by legal name, what it does, where it processes data,
        and a way to be told before we add one. The list above is based on the current implementation, not a
        maintained register.
      </p>
      <p>
        <LegalText text={t.sharing.others.disclosure} />
      </p>

      <h2>{t.location.heading}</h2>
      <p>
        <LegalText text={t.location.hosting} />
      </p>
      <p>
        <LegalText text={t.location.outside} />
      </p>
      <p className="n-placeholder">
        Missing: the transfer mechanism relied on for each non-EU processor — standard contractual clauses, an
        adequacy decision, or something else — and the transfer impact assessment behind it.
      </p>

      <h2>{t.retention.heading}</h2>
      <p>
        <LegalText text={t.retention.honest} />
      </p>
      <p>
        <LegalText text={t.retention.exceptions} />
      </p>
      <BulletList items={t.retention.items} />
      <p className="n-placeholder">
        Missing: actual retention periods for content, audit entries, ledger entries, session records and backups,
        and a period after an account or organisation closes. We will not publish numbers the software does not
        enforce.
      </p>

      <h2>{t.protection.heading}</h2>
      <p>
        <LegalText text={t.protection.intro} />
      </p>
      <BulletList items={t.protection.items} />
      <p>
        <LegalText text={t.protection.report} />
      </p>
      <p className="n-placeholder">
        Missing: whether backups are encrypted and where they are held, and our breach notification commitment —
        how quickly we tell a customer after we become aware of a personal data breach.
      </p>

      <h2>{t.cookies.heading}</h2>
      <p>
        <LegalText tags={cookieTags} text={t.cookies.geolocation} />
      </p>
      <p>
        <LegalText text={t.cookies.wholeOfIt} />
      </p>
      <BulletList items={t.cookies.items} />
      <p>
        <LegalText text={t.cookies.noTracking} />
      </p>
      <p className="n-placeholder">
        Missing: what Google Analytics stores for this website and for how long.
      </p>
      <p>
        <LegalText text={t.cookies.signIn} />
      </p>

      <h2>{t.rights.heading}</h2>
      <p>
        <LegalText text={t.rights.intro} />
      </p>
      <BulletList items={t.rights.items} />
      <p>
        <LegalText text={t.rights.write} />
      </p>
      <p>
        <LegalText text={t.rights.caveats} />
      </p>
      <p>
        <LegalText text={t.rights.automated} />
      </p>
      <p>
        <LegalText text={t.rights.complaint} />
      </p>

      <h2>{t.children.heading}</h2>
      <p>
        <LegalText text={t.children.body} />
      </p>

      <h2>{t.changes.heading}</h2>
      <p>
        <LegalText text={t.changes.body} />
      </p>
      <p className="n-placeholder">
        Missing: how we notify customers of a material change, and whether earlier versions of this policy will stay
        available.
      </p>

      <h2>{t.contact.heading}</h2>
      <p>
        <LegalText text={t.contact.body} />
      </p>
      <p className="n-placeholder">
        Missing: an EU representative under Article 27, if one is required and appointed. None is appointed today.
      </p>
    </>
  )
}
