import type { CommsEndpoint } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { providerName } from '../../facades/comms/provider-names'
import { Icon } from '../primitives/icons'

/**
 * The networks' own marks in their own colours — the way every inbox a
 * person has used before draws them, so a row is recognised before it is
 * read. A Facebook Page's messages are Messenger's, and take its mark.
 */
const PROVIDER_BRANDS = {
  facebook: {
    color: '#0084ff',
    viewBox: '0 0 512 512',
    d: 'M256.6 8c-140 0-248.6 102.3-248.6 240.6 0 72.3 29.7 134.8 78.1 177.9 8.3 7.5 6.6 11.9 8 58.2 .1 3.2 1 6.4 2.6 9.2s3.9 5.2 6.7 6.9 5.9 2.8 9.1 3 6.5-.3 9.5-1.6C174.9 479 175.6 477.2 184.6 479.6 337.8 521.8 504 423.7 504 248.6 504 110.3 396.6 8 256.6 8zM405.8 193.1l-73 115.6c-2.8 4.3-6.4 8.1-10.6 11s-9.1 4.8-14.1 5.8-10.3 .8-15.3-.4-9.7-3.4-13.8-6.4l-58.1-43.5c-2.6-1.9-5.8-3-9-3s-6.4 1.1-9 3l-78.4 59.4c-10.5 7.9-24.2-4.6-17.1-15.7l73-115.6c2.8-4.3 6.4-8.1 10.6-11s9.1-4.8 14.1-5.8 10.3-.8 15.3 .4 9.7 3.4 13.9 6.4l58.1 43.5c2.6 1.9 5.8 3 9 3s6.4-1.1 9-3l78.4-59.4c10.4-8 24.1 4.5 17.1 15.6z',
  },
  instagram: {
    color: '#e1306c',
    viewBox: '0 0 448 512',
    d: 'M224.3 141a115 115 0 1 0 -.6 230 115 115 0 1 0 .6-230zm-.6 40.4a74.6 74.6 0 1 1 .6 149.2 74.6 74.6 0 1 1 -.6-149.2zm93.4-45.1a26.8 26.8 0 1 1 53.6 0 26.8 26.8 0 1 1 -53.6 0zm129.7 27.2c-1.7-35.9-9.9-67.7-36.2-93.9-26.2-26.2-58-34.4-93.9-36.2-37-2.1-147.9-2.1-184.9 0-35.8 1.7-67.6 9.9-93.9 36.1s-34.4 58-36.2 93.9c-2.1 37-2.1 147.9 0 184.9 1.7 35.9 9.9 67.7 36.2 93.9s58 34.4 93.9 36.2c37 2.1 147.9 2.1 184.9 0 35.9-1.7 67.7-9.9 93.9-36.2 26.2-26.2 34.4-58 36.2-93.9 2.1-37 2.1-147.8 0-184.8zM399 388c-7.8 19.6-22.9 34.7-42.6 42.6-29.5 11.7-99.5 9-132.1 9s-102.7 2.6-132.1-9c-19.6-7.8-34.7-22.9-42.6-42.6-11.7-29.5-9-99.5-9-132.1s-2.6-102.7 9-132.1c7.8-19.6 22.9-34.7 42.6-42.6 29.5-11.7 99.5-9 132.1-9s102.7-2.6 132.1 9c19.6 7.8 34.7 22.9 42.6 42.6 11.7 29.5 9 99.5 9 132.1s2.7 102.7-9 132.1z',
  },
  whatsapp: {
    color: '#25d366',
    viewBox: '0 0 448 512',
    d: 'M380.9 97.1c-41.9-42-97.7-65.1-157-65.1-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480 117.7 449.1c32.4 17.7 68.9 27 106.1 27l.1 0c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3 18.6-68.1-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1s56.2 81.2 56.1 130.5c0 101.8-84.9 184.6-186.6 184.6zM325.1 300.5c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8s-14.3 18-17.6 21.8c-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7 .9-6.9-.5-9.7s-12.5-30.1-17.1-41.2c-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2s-9.7 1.4-14.8 6.9c-5.1 5.6-19.4 19-19.4 46.3s19.9 53.7 22.6 57.4c2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4s4.6-24.1 3.2-26.4c-1.3-2.5-5-3.9-10.5-6.6z',
  },
} as const

/**
 * Which network a Clients account or conversation arrived through — the only
 * place a provider becomes a picture. The brand marks are the networks' own
 * (identity, not navigation); email is the outline envelope of the menu glyph
 * family, SMS the phone and a website chat the speech bubble. It is decorative beside a printed name; `labelled`
 * names the network for assistive tech where nothing beside it does.
 */
export const CommsProviderMark = ({ labelled = false, provider, size = 14 }: {
  labelled?: boolean
  provider: CommsEndpoint['provider']
  size?: number
}) => {
  const { t } = useTranslation('comms')
  const box = { height: size, width: size }
  const mark = provider === 'email' ? (
    <svg
      aria-hidden="true"
      className="shrink-0 text-[color:var(--tx3)]"
      data-provider={provider}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      style={box}
      viewBox="0 0 24 24"
    >
      <rect height="14" rx="2" width="18" x="3" y="5" />
      <path d="M4 7l8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : provider === 'sms' ? <Icon name="phone" size="sm" />
    : (provider === 'web' || provider === 'nessie' || provider === 'apple_business') ? (
      <span className="inline-flex shrink-0 text-[color:var(--tx3)]" data-provider={provider}>
        <Icon name="message" size={size >= 16 ? 'md' : 'sm'} />
      </span>
    ) : (() => {
      const glyph = PROVIDER_BRANDS[provider]
      return (
        <svg
          aria-hidden="true"
          className="shrink-0"
          data-provider={provider}
          fill="currentColor"
          focusable="false"
          style={{ ...box, color: glyph.color }}
          viewBox={glyph.viewBox}
        >
          <path d={glyph.d} />
        </svg>
      )
    })()
  if (!labelled) return mark
  return (
    <span
      aria-label={providerName(t, provider)}
      className="inline-flex shrink-0 items-center justify-center"
      role="img"
    >
      {mark}
    </span>
  )
}
