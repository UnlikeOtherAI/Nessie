import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

// /docs/first-books: one account, two transactions, a receipt, one imported
// statement, matched and closed. Checked against the admin's cash book and bank
// reconciliation screens and their en-GB labels.

const tags = linkTags({
  access: '/docs/finance#access',
  categories: '/docs/finance-cash#categories-and-tags',
  closing: '/docs/finance-bank#close-statement',
  invoiceTutorial: '/docs/first-invoice',
  receipts: '/docs/finance-cash#receipts',
  reopen: '/docs/finance-bank#reopen-statement',
  schedules: '/docs/finance-cash#schedules',
  statements: '/docs/finance-bank#import-statement',
})

// The statement the reader imports. Its dates are written as the format to
// replace, so that it is never read as a date already in the past.
const statementCsv = `reference,date,description,amount
B001,YYYY-MM-DD,Catering order,240.00
B002,YYYY-MM-DD,Coffee beans,-86.40`

export const FirstBooksTutorialPage = () => {
  const copy = useCopy('firstBooksTutorial')
  return (
    <>
      <GuideSection copy={copy.goal} id="what-you-will-do" tags={tags} />
      <GuideSection copy={copy.record} id="record-two-transactions" tags={tags} />
      <GuideSection copy={copy.receipt} id="attach-the-receipt" tags={tags} />
      <GuideSection copy={copy.importStatement} id="import-the-statement" tags={tags}>
        <pre><code>{statementCsv}</code></pre>
      </GuideSection>
      <GuideSection copy={copy.close} id="match-and-close" tags={tags} />
      <GuideSection copy={copy.check} id="check-it-worked" tags={tags} />
      <GuideSection copy={copy.next} id="what-next" tags={tags} />
    </>
  )
}
