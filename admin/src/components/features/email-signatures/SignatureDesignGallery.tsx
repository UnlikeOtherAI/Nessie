import { useTranslation } from 'react-i18next'
import type { SignatureDesign } from '@nessie/schemas'

export const SIGNATURE_STARTS = [
  { id: 'simple', layout: 'stacked', accentColor: null, divider: true },
  { id: 'logoLeft', layout: 'sideBySide', accentColor: null, divider: false },
  { id: 'banner', layout: 'stacked', accentColor: '#285d9a', divider: true },
  { id: 'compact', layout: 'stacked', accentColor: null, divider: false },
] as const

export const signatureSample = (id: string) =>
  id === 'compact' ? '**{FULL_NAME}**\n{EMAIL}' : '**{FULL_NAME}**\n{POSITION}\n{EMAIL}'

export const SignatureDesignGallery = ({ disabled, onChoose }: {
  disabled: boolean
  onChoose: (design: Pick<SignatureDesign, 'layout' | 'accentColor' | 'divider'>, sample: string) => void
}) => {
  const { t } = useTranslation('emailSignatures')
  const names = { simple: t('design.simple'), logoLeft: t('design.logoLeft'),
    banner: t('design.withBanner'), compact: t('design.compact') }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {SIGNATURE_STARTS.map(({ id, ...design }) => (
        <button className="grid min-w-0 gap-3 rounded-lg border border-[color:var(--sep)] p-3 text-start hover:bg-[color:var(--overlay-weak)]"
          disabled={disabled} key={id} type="button" onClick={() => onChoose(design, signatureSample(id))}>
          <span aria-hidden="true" className="grid h-14 content-start gap-1.5">
            {design.divider ? <span className="h-px bg-[color:var(--accent)]" /> : null}
            <span className="flex min-w-0 gap-2">
              {id === 'logoLeft' ? <span className="size-5 shrink-0 rounded bg-[color:var(--accent-soft)]" /> : null}
              <span className="grid flex-1 content-start gap-1.5">
                <span className="h-1 w-3/4 rounded bg-[color:var(--tx2)]" />
                <span className="h-1 w-1/2 rounded bg-[color:var(--sep)]" />
                {id !== 'compact' ? <span className="h-1 w-2/3 rounded bg-[color:var(--sep)]" /> : null}
              </span>
            </span>
            {id === 'banner' ? <span className="h-4 rounded bg-[color:var(--accent-soft)]" /> : null}
          </span>
          <span className="text-sm">{names[id]}</span>
        </button>
      ))}
    </div>
  )
}
