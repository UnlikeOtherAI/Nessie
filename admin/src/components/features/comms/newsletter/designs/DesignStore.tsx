import { useMemo } from 'react'
import { NEWSLETTER_EMPTY_BRAND } from '@nessie/schemas'
import type { DesignChoice, DesignPictures } from '@nessie/newsletter-designs'

import { useNewsletterSettings, useUpdateNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { useOpenRoute } from '../../../../../navigation/useOpenRoute'
import { NewsletterPicturesProvider, useNewsletterPictures } from '../builder/pictures'
import { DesignStorePane, type ChosenDesign } from './DesignStorePane'

type StoreProps = {
  initial?: { choice: DesignChoice; id: string } | null
  /** Leaves the dialog the store is a step of, on the way to the team's own pictures and pages. */
  onLeave: () => void
  onUse: (chosen: ChosenDesign) => void
}

const Store = ({ initial, onLeave, onUse }: StoreProps) => {
  const navigate = useOpenRoute()
  const settings = useNewsletterSettings()
  const update = useUpdateNewsletterSettings()
  const pictures = useNewsletterPictures()
  const brand = settings.data?.brand ?? NEWSLETTER_EMPTY_BRAND
  const { mutate } = update
  // An industry somebody names is the team's from then on; "each design's own" and the team's pictures are a look,
  // not a choice to keep.
  const onPictures = (next: DesignPictures) => {
    if (next === 'each' || next === 'own' || next === brand.industry) return
    mutate({ brand: { industry: next } })
  }
  return (
    <DesignStorePane
      brand={brand}
      initial={initial}
      onPictures={onPictures}
      onSettings={() => { onLeave(); void navigate('/comms/newsletter?tab=settings') }}
      onUse={onUse}
      pictureUrl={pictures.urlFor}
    />
  )
}

/**
 * The design store with what it needs of the team around it: the brand the
 * team keeps in Newsletter › Settings, and its own pictures' bytes where a
 * design is shown with them.
 */
export const DesignStore = (props: StoreProps) => {
  const settings = useNewsletterSettings()
  const own = useMemo(() => Object.values(settings.data?.brand.ownPictures ?? {}), [settings.data?.brand.ownPictures])
  return (
    <NewsletterPicturesProvider folder={settings.data?.picturesFolder ?? null} wanted={own}>
      <Store {...props} />
    </NewsletterPicturesProvider>
  )
}
