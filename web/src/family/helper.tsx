import { useCopy } from '../i18n/catalog'

export type HelperKey = 'nessie' | 'digit' | 'lingo' | 'atom' | 'sage' | 'coach' | 'basil' | 'tick' | 'clip'
  | 'atlas'

const looks: Record<HelperKey, { background: string; text: string }> = {
  atlas: { background: '#e3f6c5', text: '#4c7a0f' },
  atom: { background: '#c5f1f7', text: '#0a7483' },
  basil: { background: '#fff0b0', text: '#8a6500' },
  clip: { background: '#e3e7ee', text: '#586172' },
  coach: { background: '#ffdcc2', text: '#b4500f' },
  digit: { background: '#bcd8ff', text: '#0149b8' },
  lingo: { background: '#ffc6de', text: '#c2125f' },
  nessie: { background: '#b6f5dd', text: '#04795c' },
  sage: { background: '#f1d6c2', text: '#864a26' },
  tick: { background: '#d9cfff', text: '#5b3fe0' },
}

/** The approved small portrait; callers with a visible name pass an empty alt. */
export function Helper({ alt, className, loading = 'lazy', name, size = 96 }: {
  alt?: string
  className?: string
  loading?: 'eager' | 'lazy'
  name: HelperKey
  size?: number
}) {
  const item = useCopy('family').helpers.items[name]
  return (
    <img
      alt={alt ?? item.name}
      className={className ? `f-helper-portrait ${className}` : 'f-helper-portrait'}
      height={size}
      loading={loading}
      src={`/media/family/helpers/${name}-128.webp`}
      style={{ background: looks[name].background }}
      width={size}
    />
  )
}

/** The helper's colour for its name and role, dark enough to read on white. */
export const helperColour = (name: HelperKey) => looks[name].text
