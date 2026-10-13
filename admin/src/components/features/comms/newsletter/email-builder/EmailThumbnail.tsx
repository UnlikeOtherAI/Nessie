import { useTranslation } from 'react-i18next'

import type { EmailDocument } from '../email-blocks'
import { EMAIL_WIDTH, EmailRender } from './EmailRender'

const SCALE = 0.25

/**
 * The email drawn small but true — the real blocks at a quarter size, clipped
 * to a card — so a template or a draft is picked by look, not by name.
 */
export const EmailThumbnail = ({ document }: { document: EmailDocument }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div aria-hidden="true" className="overflow-hidden rounded bg-[color:var(--overlay-weak)]" style={{ height: 110, width: EMAIL_WIDTH * SCALE }}>
      <div style={{ pointerEvents: 'none', transform: `scale(${SCALE})`, transformOrigin: 'top left', width: EMAIL_WIDTH }}>
        <EmailRender blocks={document.blocks} listName={t('builder.footer.genericList')} style={document.style} />
      </div>
    </div>
  )
}
