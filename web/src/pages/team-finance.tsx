import { useId, useState } from 'react'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { useLocale } from '../i18n/locale-context'
import { Rich } from '../i18n/rich'

const guide = linkTags({ guide: '/docs/clients#team-finance' })

function InvoiceExample() {
  const copy = useCopy('teamFinance').example
  const { tag } = useLocale()
  const [payment, setPayment] = useState(true)
  const [credit, setCredit] = useState(true)
  const balanceLabel = useId()
  const format = new Intl.NumberFormat(tag, { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 })
  const invoice = 120
  const paymentAmount = 35
  const creditAmount = 12
  const outstanding = invoice - (payment ? paymentAmount : 0) - (credit ? creditAmount : 0)

  return (
    <figure className="n-finance-example">
      <figcaption>{copy.title}</figcaption>
      <div className="n-finance-line"><span>{copy.invoice}</span><bdi>{format.format(invoice)}</bdi></div>
      <fieldset>
        <legend>{copy.entries}</legend>
        <label>
          <input checked={payment} onChange={(event) => setPayment(event.target.checked)} type="checkbox" />
          <span>{copy.payment}</span><bdi>{format.format(-paymentAmount)}</bdi>
        </label>
        <label>
          <input checked={credit} onChange={(event) => setCredit(event.target.checked)} type="checkbox" />
          <span>{copy.credit}</span><bdi>{format.format(-creditAmount)}</bdi>
        </label>
      </fieldset>
      <div className="n-finance-line n-finance-balance">
        <span id={balanceLabel}>{copy.balance}</span>
        <output aria-labelledby={balanceLabel}><bdi>{format.format(outstanding)}</bdi></output>
      </div>
    </figure>
  )
}

export function TeamFinancePage() {
  const copy = useCopy('teamFinance')
  return (
    <>
      <p>{copy.intro}</p>
      <p className="n-prose-fork">{copy.rollout}</p>
      <InvoiceExample />
      <h2 id="receipts">{copy.receipts.title}</h2>
      <p>{copy.receipts.text}</p>
      <h2 id="statements">{copy.bank.title}</h2>
      <p>{copy.bank.text}</p>
      <h2 id="accounting-statements">{copy.accounting.title}</h2>
      <p><Rich text={copy.accounting.text} /></p>
      <h2 id="schedules">{copy.schedules.title}</h2>
      <p>{copy.schedules.text}</p>
      <p><Rich tags={guide} text={copy.start.text} /></p>
      <p><Button href={contactUrl}>{copy.start.cta}</Button></p>
    </>
  )
}
