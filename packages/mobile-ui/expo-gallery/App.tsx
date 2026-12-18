import { useEffect, useState } from 'react'
import { Linking } from 'react-native'
import { NessieGalleryView } from '../src/gallery'

type Opening = { page?: string; scheme?: 'light' | 'dark' }

/**
 * Reads the link the gallery was opened with, so one page can be opened, and pictured, directly:
 * `exp://<host>:8081/--/example-list?scheme=dark`. A link with no page opens the list of pages.
 */
function readOpening(url: string | null): Opening {
  const match = url === null ? null : /\/--\/([a-z-]+)?(?:\?(.*))?$/.exec(url)
  if (!match) return {}
  const scheme = /(?:^|&)scheme=(light|dark)(?:&|$)/.exec(match[2] ?? '')?.[1]
  return { page: match[1], scheme: scheme === 'dark' || scheme === 'light' ? scheme : undefined }
}

/** The whole app: the React Native gallery of `@nessie/mobile-ui`, read from the library's source. */
export default function App() {
  const [opening, setOpening] = useState<{ url: string | null } | undefined>(undefined)

  useEffect(() => {
    void Linking.getInitialURL().then((url) => setOpening((current) => current ?? { url }))
    const subscription = Linking.addEventListener('url', (event) => setOpening({ url: event.url }))
    return () => subscription.remove()
  }, [])

  if (opening === undefined) return null
  const { page, scheme } = readOpening(opening.url)
  return <NessieGalleryView key={opening.url ?? 'home'} initialPage={page} initialScheme={scheme} />
}
