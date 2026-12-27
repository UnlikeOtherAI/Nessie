import { useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { NessieLink, NessieNotice, radius, space, useNessiePalette } from '@nessie/mobile-ui/shell'
import { navigationCopy } from '../navigation/copy'
import { ScreenTheme } from '../theme/ScreenTheme'
import type { Announcements } from './announcements'
import type { AnnouncementProps } from './index'

/** Wide enough to read, and no wider than a phone on an iPad. */
const WIDEST = 560

function AnnouncementCard({ above, announcements, core, locale, link, text }: Omit<AnnouncementProps, 'palette'> & {
  announcements: Announcements
  link: string | null
  text: string
}) {
  const palette = useNessiePalette()
  const copy = navigationCopy(locale).announcement
  const follow = (address: string): void => {
    if (address.startsWith('/')) core.navigation.open(address)
    else core.links.receiveUrl(address)
  }
  return (
    <View pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: above, padding: space.s16, alignItems: 'center' }}>
      {/* The colour of a notice lets what lies beneath show through. */}
      <View style={{ width: '100%', maxWidth: WIDEST, borderRadius: radius.lg, backgroundColor: palette.surface }}>
        <NessieNotice title={copy.title} message={text} onDismiss={announcements.close}>
          {link !== null && <NessieLink title={copy.open} onPress={() => follow(link)} />}
        </NessieNotice>
      </View>
    </View>
  )
}

/** The announcement over the first screen of a section, until the person closes it. */
export function AnnouncementNotice({ above, announcements, core, locale, palette }: AnnouncementProps & {
  announcements: Announcements
}) {
  const shown = useSyncExternalStore(announcements.subscribe, announcements.getState)
  if (!shown) return null
  return (
    <ScreenTheme palette={palette} locale={locale}>
      <AnnouncementCard above={above} announcements={announcements} core={core} locale={locale}
        link={shown.link} text={shown.text} />
    </ScreenTheme>
  )
}
