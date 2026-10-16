import { useTranslation } from 'react-i18next'
import { WEBSITE_CHAT_MARKS, type WebsiteChatIcon, type WebsiteChatMark } from '@nessie/schemas'
import { WEBSITE_CHAT_MARK_PATHS } from '@nessie/website-chat'

import { Icon } from '../../../primitives/icons'
import { EmojiField } from '../../../shared/EmojiField'
import { markForeground } from './website-chat-snippet'

/**
 * The bubble's mark: the six the widget draws, painted on the chosen colour
 * exactly as the bubble will be, and an emoji in the same row. The drawings
 * are the widget's own (`WEBSITE_CHAT_MARK_PATHS`), so what is chosen here is
 * what a visitor sees.
 */
export const WebsiteChatMarkPicker = ({ accent, onChange, value }: {
  accent: string
  onChange: (icon: WebsiteChatIcon) => void
  value: WebsiteChatIcon
}) => {
  const { t } = useTranslation('websiteChat')
  const foreground = markForeground(accent)
  const choose = (name: WebsiteChatMark) => onChange({ kind: 'mark', name })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div aria-label={t('look.mark')} className="flex flex-wrap items-center gap-2" role="radiogroup">
        {WEBSITE_CHAT_MARKS.map((name) => {
          const selected = value.kind === 'mark' && value.name === name
          return (
            <button
              aria-checked={selected}
              aria-label={t(`look.marks.${name}`)}
              className={`flex h-11 w-11 items-center justify-center rounded-full transition-shadow ${
                selected ? 'ring-2 ring-[color:var(--accent)] ring-offset-2 ring-offset-[color:var(--panel)]'
                  : 'hover:ring-2 hover:ring-[color:var(--border-strong)]'}`}
              key={name}
              onClick={() => choose(name)}
              role="radio"
              style={{ background: accent }}
              title={t(`look.marks.${name}`)}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                height="22"
                stroke={foreground}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                viewBox="0 0 24 24"
                width="22"
              >
                <path d={WEBSITE_CHAT_MARK_PATHS[name]} />
              </svg>
            </button>
          )
        })}
      </div>
      {/* The hint and its button wrap as one, so neither is ever alone on a line. */}
      <span className="inline-flex items-center gap-2">
        <span className="text-sm text-[color:var(--tx3)]">{t('look.emojiHint')}</span>
        <EmojiField
          fallback={<Icon name="smile" size="md" />}
          label={t('look.emoji')}
          onChange={(emoji) => onChange(emoji ? { kind: 'emoji', emoji } : { kind: 'mark', name: 'chat' })}
          removeLabel={t('look.emojiRemove')}
          value={value.kind === 'emoji' ? value.emoji : null}
        />
      </span>
    </div>
  )
}
