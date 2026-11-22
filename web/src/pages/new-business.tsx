// "We find the work. Your salespeople close the deal.": the page a managing director
// reads to decide whether to talk to us. It is about the result, in any trade:
// agents watch every tender and every buyer, make contact, follow up, and hand
// a salesperson a booked meeting with a brief. The `/sales` article is its
// pair: the same work step by step, for the people who will run it. This page
// links to it under the five steps, and the article opens with the way back.
//
// Each part has a picture: a drawing under the title and on each example
// market (no words in them, so they serve every language), and three charts
// drawn in code so their labels are translated: who gets followed, the steps as
// a funnel, and the three weeks before the example meeting.
//
// The words are the `newBusiness` catalog; the sentence under the title is the
// page's registry copy. Icons, addresses and the example's names stay here.
import { faWhatsapp } from '@fortawesome/free-brands-svg-icons'
import {
  faArrowRight,
  faBolt,
  faBuilding,
  faCircleCheck,
  faCommentSms,
  faEnvelope,
  faFileContract,
  faPhone,
  faShareNodes,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { contactEmail, contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { Wave } from '../home/wave'
import { useCopy, type Catalogs } from '../i18n/catalog'
import { emailTag, linkTags } from '../i18n/link-tags'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { Coverage } from './new-business/coverage'
import { Funnel } from './new-business/funnel'
import { Handover } from './new-business/handover'

type Copy = Catalogs['newBusiness']
type ChannelKey = Exclude<keyof Copy['how']['channels'], 'label' | 'soon'>
type Channel = { icon: IconDefinition; key: ChannelKey }

/** What a sales team cannot keep up with, in the order the page argues it. */
const points: { icon: IconDefinition; key: keyof Copy['why']['points'] }[] = [
  { icon: faFileContract, key: 'tenders' },
  { icon: faBuilding, key: 'buyers' },
  { icon: faBolt, key: 'first' },
]

/** How an agent reaches a buyer today. */
const channels: Channel[] = [
  { icon: faEnvelope, key: 'email' },
  { icon: faCommentSms, key: 'text' },
  { icon: faShareNodes, key: 'social' },
]

/** Not delivered yet, and shown as such: a page that promised them would be found out on the first call. */
const comingChannels: Channel[] = [
  { icon: faWhatsapp, key: 'whatsapp' },
  { icon: faPhone, key: 'calls' },
]

/** The example markets, each with its picture; the last card is the reader's own and opens the contact form. */
const cases: Exclude<keyof Copy['cases']['items'], 'yours'>[] = ['tenders', 'brewery', 'architects', 'chemicals', 'metal']

/** Drawn for this page in the site's colours, with no words in them, so one picture serves every language. */
const art = (name: string) => `/media/new-business/${name}.webp`

const Channels = ({ copy }: { copy: Copy['how']['channels'] }) => {
  const chips = (list: Channel[], soon: boolean) => list.map(({ icon, key }) => (
    <li className={soon ? 'n-nb-channel n-nb-channel-soon' : 'n-nb-channel'} key={key}>
      <FontAwesomeIcon aria-hidden="true" icon={icon} />
      {copy[key]}
    </li>
  ))
  return (
    <div className="n-nb-channels">
      <h3>{copy.label}</h3>
      <ul>{chips(channels, false)}</ul>
      <h3 className="n-nb-channels-soon">{copy.soon}</h3>
      <ul>{chips(comingChannels, true)}</ul>
    </div>
  )
}

export const NewBusinessPage = () => {
  const copy = useCopy('newBusiness')
  const { summary } = useCopy('pageMeta').pages.newBusiness
  const { yours } = copy.cases.items
  return (
    <>
      <section className="n-nb-head">
        <p className="n-kicker">{copy.head.kicker}</p>
        {/* The page's title, one sentence to a line: who does which half. */}
        <h1>{copy.head.lines.map((line) => <span key={line}>{line} </span>)}</h1>
        <p className="n-lede">{summary}</p>
        <div className="n-actions">
          <Button href={contactUrl}>{copy.head.cta}</Button>
          <a className="n-btn n-btn-ghost" href="#how">{copy.head.how}</a>
        </div>
        <p className="n-nb-proof">
          <FontAwesomeIcon aria-hidden="true" icon={faCircleCheck} />
          {copy.head.proof}
        </p>
      </section>

      {/* Many buyers watched, one meeting won: the headline as a picture. */}
      <div className="n-container">
        <img alt="" className="n-nb-hero-art" fetchPriority="high" height={696} src={art('hero')} width={1536} />
      </div>

      <section className="n-nb-section" id="why">
        <div className="n-container">
          <p className="n-kicker">{copy.why.kicker}</p>
          <h2 className="n-h2">{copy.why.title}</h2>
          <p className="n-lede">{copy.why.text}</p>
          <Coverage />
          <ul className="n-nb-points">
            {points.map(({ icon, key }) => (
              <li className="n-nb-point" key={key}>
                <span aria-hidden="true" className="n-nb-icon"><FontAwesomeIcon icon={icon} /></span>
                <h3>{copy.why.points[key].title}</h3>
                <p>{copy.why.points[key].text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="n-nb-section n-nb-section-last" id="how">
        <div className="n-container">
          <p className="n-kicker">{copy.how.kicker}</p>
          <h2 className="n-h2">{copy.how.title}</h2>
          <p className="n-lede">{copy.how.text}</p>
          <Funnel />
          <Channels copy={copy.how.channels} />
          {/* Where "how exactly?" is asked: the Sales department article is the same work, step by step. */}
          <p className="n-nb-detail">
            <Rich tags={linkTags({ sales: '/sales' })} text={copy.how.detail} />
          </p>
        </div>
      </section>

      <section className="n-nb-handover" id="handover">
        <div className="n-container">
          <p className="n-kicker">{copy.handover.kicker}</p>
          <h2 className="n-h2">{copy.handover.title}</h2>
          <p className="n-lede">{copy.handover.text}</p>
          <Handover />
          <p className="n-nb-after">{copy.handover.after}</p>
        </div>
      </section>
      <Wave bottom="#fff" top="var(--n-ink)" />

      {/* Straight after the handover: agents writing to buyers raises one worry, and this answers it. */}
      <section className="n-nb-section" id="control">
        <div className="n-container">
          <p className="n-kicker">{copy.control.kicker}</p>
          <h2 className="n-h2">{copy.control.title}</h2>
          <p className="n-lede">{copy.control.text}</p>
          <ul className="n-together-points">
            {copy.control.points.map((point) => <li key={point}>{point}</li>)}
          </ul>
        </div>
      </section>

      <section className="n-nb-section n-nb-section-last" id="markets">
        <div className="n-container">
          <p className="n-kicker">{copy.cases.kicker}</p>
          <h2 className="n-h2">{copy.cases.title}</h2>
          <p className="n-lede">{copy.cases.text}</p>
          <ul className="n-nb-cases">
            {cases.map((key) => (
              <li className="n-nb-case" key={key}>
                <img alt="" className="n-nb-case-art" height={432} loading="lazy" src={art(key)} width={768} />
                <h3>{copy.cases.items[key].title}</h3>
                <p>{copy.cases.items[key].text}</p>
              </li>
            ))}
            <li>
              <LocalLink className="n-nb-case n-nb-case-yours" to={contactUrl}>
                <h3>{yours.title}</h3>
                <p>{yours.text}</p>
                <em>{yours.cta} <FontAwesomeIcon aria-hidden="true" icon={faArrowRight} /></em>
              </LocalLink>
            </li>
          </ul>
        </div>
      </section>

      <section className="n-final n-nb-final">
        <h2 className="n-h2">{copy.final.title}</h2>
        <p>{copy.final.text}</p>
        <div className="n-actions">
          <Button href={contactUrl} light>{copy.final.cta}</Button>
        </div>
        <p className="n-nb-final-small"><Rich tags={emailTag(contactEmail)} text={copy.final.reply} /></p>
        <p className="n-nb-final-small"><Rich tags={linkTags({ eu: '/eu' })} text={copy.final.maker} /></p>
      </section>
    </>
  )
}
