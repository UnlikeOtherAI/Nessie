// The prose of /terms. The title, the lede, the route and every link to this
// page come from `registry.ts`; this file starts at <h2> and says nothing the
// repository cannot back up. The words live in `locales/en-gb/terms.json`.
// Anything we cannot establish is an `n-placeholder`, hidden until verified
// rather than filled with boilerplate; those notes are for the maintainers and
// stay in English here, and the sentence that replaces one goes in the catalog.
import { useCopy } from '../i18n/catalog'
import { BulletList, LegalText } from './legal-text'

export const TermsPage = () => {
  const t = useCopy('terms')
  const { columns, rows } = t.fees.table
  return (
    <>
      <p>
        <LegalText text={t.draft} />
      </p>

      <h2>{t.parties.heading}</h2>
      <p>
        <LegalText text={t.parties.company} />
      </p>
      <p className="n-placeholder">
        Missing: the company registration number (IČO) and the registered office address.
      </p>
      <p className="n-placeholder">
        Missing: the VAT number, if the company is VAT registered.
      </p>
      <p className="n-placeholder">
        Missing: the effective date of these terms.
      </p>

      <h2>{t.cloud.heading}</h2>
      <p>
        <LegalText text={t.cloud.scope} />
      </p>

      <h2>{t.accounts.heading}</h2>
      <p>
        <LegalText text={t.accounts.sso} />
      </p>
      <p>
        <LegalText text={t.accounts.consequences} />
      </p>
      <p>
        <LegalText text={t.accounts.responsibility} />
      </p>

      <h2>{t.use.heading}</h2>
      <p>
        <LegalText text={t.use.intro} />
      </p>
      <BulletList items={t.use.items} />
      <p>
        <LegalText text={t.use.credentials} />
      </p>

      <h2>{t.fees.heading}</h2>
      <p>
        <LegalText text={t.fees.intro} />
      </p>
      <table>
        <thead>
          <tr>
            <th>{columns.what}</th>
            <th>{columns.price}</th>
            <th>{columns.counted}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.what}>
              <td>{row.what}</td>
              <td>{row.price}</td>
              <td>{row.counted}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <LegalText text={t.fees.ownAccounts} />
      </p>
      <p>
        <LegalText text={t.fees.ledger} />
      </p>
      <p>
        <LegalText text={t.fees.billing} />
      </p>
      <p className="n-placeholder">
        Missing: whether prices are stated excluding VAT, how VAT applies to customers inside and outside the Czech
        Republic, and how the reverse charge is handled for EU business customers.
      </p>
      <p className="n-placeholder">
        Missing: payment terms — when an invoice falls due, what happens if it is not paid, whether there is a
        refund or a pro-rata credit when you remove users mid-month, and how much notice we give before a price
        change.
      </p>

      <h2>{t.data.heading}</h2>
      <p>
        <LegalText text={t.data.ownership} />
      </p>
      <p>
        <LegalText text={t.data.processing} />
      </p>
      <p>
        <LegalText text={t.data.selfHosted} />
      </p>
      <p className="n-placeholder">
        Missing: a data processing agreement (DPA) for Nessie Cloud customers, which EU business customers will ask
        for before signing. There is no published DPA yet.
      </p>

      <h2>{t.agents.heading}</h2>
      <p>
        <LegalText text={t.agents.software} />
      </p>
      <p>
        <LegalText text={t.agents.responsibility} />
      </p>
      <p>
        <LegalText text={t.agents.actions} />
      </p>

      <h2>{t.availability.heading}</h2>
      <p>
        <LegalText text={t.availability.intro} />
      </p>
      <BulletList items={t.availability.items} />
      <p className="n-placeholder">
        Missing: support hours, target response times, any maintenance window, and whether a paid support or SLA
        tier will exist.
      </p>

      <h2>{t.warranties.heading}</h2>
      <p>
        <LegalText text={t.warranties.disclaimer} />
      </p>

      <h2>{t.liability.heading}</h2>
      <p>
        <LegalText text={t.liability.mandatory} />
      </p>
      <p>
        <LegalText text={t.liability.exclusions} />
      </p>
      <p className="n-placeholder">
        Missing: the cap on our total liability to a Nessie Cloud customer. This needs a specific figure or formula
        — a common one is the fees paid in the twelve months before the claim — and we will not invent one here.
      </p>

      <h2>{t.termination.heading}</h2>
      <p>
        <LegalText text={t.termination.ending} />
      </p>
      <p>
        <LegalText text={t.termination.discontinuation} />
      </p>
      <p className="n-placeholder">
        Missing: a stated period after termination during which we keep your data available for export, and the
        point at which it is deleted. There is no self-service export and no self-service deletion in the product
        today — both are done by hand on request — so no dated contract can honestly be published yet.
      </p>

      <h2>{t.changes.heading}</h2>
      <p>
        <LegalText text={t.changes.update} />
      </p>
      <p className="n-placeholder">
        Missing: how much notice we give before a material change takes effect, and whether notice is by email or
        only by publishing here.
      </p>

      <h2>{t.law.heading}</h2>
      <p>
        <LegalText text={t.law.governing} />
      </p>
      <p>
        <LegalText text={t.law.severability} />
      </p>

      <h2>{t.contact.heading}</h2>
      <p>
        <LegalText text={t.contact.write} />
      </p>
    </>
  )
}
