import { useEffect, useState } from 'react'
import { hero } from './hero-content'

export function HeroHeadline({ apiOrigin }: { apiOrigin: string }) {
  const [isEu, setIsEu] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 5000)
    setIsEu(false)
    void fetch(new URL('/api/homepage-region', apiOrigin), {
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return
      const body: unknown = await response.json()
      if (!controller.signal.aborted && body && typeof body === 'object' && 'data' in body) {
        const data = body.data
        setIsEu(!!data && typeof data === 'object' && 'region' in data && data.region === 'eu')
      }
    }).catch(() => { /* World remains visible if the lookup is unavailable. */ })
      .finally(() => window.clearTimeout(timer))
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [apiOrigin])
  return <h1 className="n-h1">{isEu ? hero.euTitle : hero.title}</h1>
}
