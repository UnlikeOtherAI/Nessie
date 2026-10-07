import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A picture of another app's screen, drawn on a tiny, deliberately
 * old-fashioned desktop — blue sky, a green hill, a blue bar along the bottom —
 * so nobody mistakes the example for this page or types its values in.
 */
export const ExampleScreen = ({ caption, children }: { caption: string; children: ReactNode }) => {
  const { t } = useTranslation('computersHome')
  return (
    <figure className="mx-auto grid w-full max-w-sm gap-1.5">
      <div
        aria-hidden
        className="relative overflow-hidden rounded-xl border border-[color:var(--sep)] shadow-sm"
        style={{ background: 'linear-gradient(to bottom, var(--info-soft) 0%, var(--panel) 70%)' }}
      >
        <span className="absolute -bottom-14 -left-12 h-32 w-[150%] rounded-[50%] bg-[color:var(--success)] opacity-70" />
        <span className="absolute -bottom-20 right-0 h-32 w-[70%] rounded-[50%] bg-[color:var(--success)] opacity-90" />
        <div className="relative px-6 pb-8 pt-5">{children}</div>
        <div className="relative flex h-7 items-center gap-2 bg-[color:var(--info)] px-2">
          <span className="rounded-sm bg-[color:var(--success)] px-2 py-0.5 text-[10px] font-bold italic text-[color:var(--on-accent)]">
            {t('example.start')}
          </span>
          <span className="ml-auto rounded-sm bg-[color:var(--info-text)] px-2 py-0.5 text-[10px] text-[color:var(--on-accent)] opacity-70">
            {t('example.clock')}
          </span>
        </div>
      </div>
      <figcaption className="text-center text-xs text-[color:var(--tx3)]">{caption}</figcaption>
    </figure>
  )
}
