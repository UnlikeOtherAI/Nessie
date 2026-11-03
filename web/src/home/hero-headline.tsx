import { useEffect, useState } from 'react'
import { useCopy } from '../i18n/catalog'
import { visitorRegion } from '../i18n/visitor-region'

export function HeroHeadline({ apiOrigin }: { apiOrigin: string }) {
  const hero = useCopy('hero')
  const [isEu, setIsEu] = useState(false)
  useEffect(() => {
    let current = true
    setIsEu(false)
    // World remains visible if the lookup is unavailable.
    void visitorRegion(apiOrigin).then(({ region }) => { if (current) setIsEu(region === 'eu') })
    return () => { current = false }
  }, [apiOrigin])
  return <h1 className="n-h1">{isEu ? hero.euTitle : hero.title}</h1>
}
