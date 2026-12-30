import { useCopy } from '../i18n/catalog'

/**
 * The companies whose startup programmes back Nessie, in the order they are
 * drawn. A company is only listed for support Nessie uses or is moving onto,
 * and only when its terms allow the logo; what each one does for us is
 * `home.json` → `supporters.items.<key>`.
 */
export const supporters = [
  { key: 'sentry', name: 'Sentry', href: 'https://sentry.io', width: 135.5, height: 40.5 },
  { key: 'e2b', name: 'E2B', href: 'https://e2b.dev', width: 104, height: 30 },
  { key: 'livekit', name: 'LiveKit', href: 'https://livekit.io', width: 793, height: 182 },
  { key: 'nimble', name: 'Nimble', href: 'https://www.nimbleway.com', width: 199, height: 28 },
  { key: 'mixpanel', name: 'Mixpanel', href: 'https://mixpanel.com', width: 798, height: 189 },
] as const

export function Supporters() {
  const copy = useCopy('home').supporters
  return (
    <section className="n-supporters" id="supporters">
      <div className="n-container">
        <h2 className="n-supporters-title">{copy.title}</h2>
        <ul className="n-supporters-row">
          {supporters.map((supporter) => (
            <li key={supporter.key}>
              <a href={supporter.href} rel="noopener" target="_blank">
                <img
                  alt={supporter.name}
                  className={`n-supporter-logo n-supporter-${supporter.key}`}
                  height={supporter.height}
                  loading="lazy"
                  src={`/media/supporters/${supporter.key}.svg`}
                  width={supporter.width}
                />
              </a>
              <span>{copy.items[supporter.key]}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
