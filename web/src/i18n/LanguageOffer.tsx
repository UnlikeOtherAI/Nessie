// "Would you like to read this website in French?" — asked once, in French.
//
// When the visitor's address is in a country the site has a language for,
// and that is not the language on screen, a small dialog offers it. Every
// line is written in the offered language, with the same line underneath in
// small type in the language the visitor arrived in, so both the person who
// reads French and the one who does not know what they are agreeing to.
// Nothing switches by itself: crawlers and travellers keep the page they
// asked for. An answer either way is remembered on the device.

import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { fill, loadNamespace, type Catalogs } from './catalog'
import { chosenLocale, declinedOffer, rememberChosenLocale, rememberDeclinedOffer } from './choice'
import { samePageIn } from './LanguagePicker'
import { useCanonicalPath, useLocale } from './locale-context'
import { localeFor, type Locale } from './locales'
import { suggestLocale } from './suggest'
import { visitorRegion } from './visitor-region'

type Offer = { target: Locale; there: Catalogs['prompt']; here: Catalogs['prompt'] }

const browserLanguages = (): string[] => {
  const list = navigator.languages?.filter(Boolean) ?? []
  return list.length ? [...list] : navigator.language ? [navigator.language] : []
}

/** Two lines of one sentence: the offered language, then the arrival language underneath. */
const Line = ({ as: Tag = 'p', className, here, offer, there }: {
  as?: 'h2' | 'p' | 'span'
  className?: string
  here: string
  offer: Offer
  there: string
}) => {
  const current = useLocale()
  const sameLanguage = offer.target.tag.split('-')[0] === current.tag.split('-')[0]
  return (
    <Tag className={className}>
      <span dir={offer.target.dir} lang={offer.target.tag}>{there}</span>
      {sameLanguage ? null : (
        <small className="n-offer-sub" dir={current.dir} lang={current.tag}>{here}</small>
      )}
    </Tag>
  )
}

export const LanguageOffer = ({ apiOrigin }: { apiOrigin: string }) => {
  const current = useLocale()
  const canonical = useCanonicalPath()
  const { hash } = useLocation()
  const [offer, setOffer] = useState<Offer | null>(null)
  const accept = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (chosenLocale()) return undefined
    let live = true
    void (async () => {
      const { country } = await visitorRegion(apiOrigin)
      const code = suggestLocale(country, browserLanguages())
      if (!code || code === current.code || declinedOffer() === code) return
      try {
        const [there, here] = await Promise.all([
          loadNamespace(code, 'prompt'),
          loadNamespace(current.code, 'prompt'),
        ])
        if (live) setOffer({ here, target: localeFor(code), there })
      } catch {
        // A catalog that failed to load means no offer, not a broken page.
      }
    })()
    return () => { live = false }
  }, [apiOrigin, current.code])

  useEffect(() => {
    if (!offer) return undefined
    accept.current?.focus()
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      rememberDeclinedOffer(offer.target.code)
      setOffer(null)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [offer])

  if (!offer) return null

  const decline = () => {
    rememberDeclinedOffer(offer.target.code)
    setOffer(null)
  }
  const switchLanguage = () => {
    rememberChosenLocale(offer.target.code)
    window.location.assign(samePageIn(canonical, hash, offer.target))
  }
  const offered = { language: offer.target.name }
  const staying = { language: current.name }

  return (
    <div className="n-offer-backdrop">
      <div aria-labelledby="n-offer-title" aria-modal="true" className="n-offer" role="dialog">
        <span aria-hidden="true" className="n-offer-flag n-flag">{offer.target.flag}</span>
        <div id="n-offer-title">
          <Line
            as="h2"
            here={fill(offer.here.question, offered)}
            offer={offer}
            there={fill(offer.there.question, offered)}
          />
        </div>
        <Line className="n-offer-hint" here={offer.here.hint} offer={offer} there={offer.there.hint} />
        <div className="n-offer-actions">
          <button className="n-btn" onClick={switchLanguage} ref={accept} type="button">
            <Line
              as="span"
              here={fill(offer.here.accept, offered)}
              offer={offer}
              there={fill(offer.there.accept, offered)}
            />
          </button>
          <button className="n-btn n-btn-ghost" onClick={decline} type="button">
            <Line
              as="span"
              here={fill(offer.here.decline, staying)}
              offer={offer}
              there={fill(offer.there.decline, staying)}
            />
          </button>
        </div>
      </div>
    </div>
  )
}
