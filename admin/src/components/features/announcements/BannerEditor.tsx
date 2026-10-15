import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useSaveBanner, type Banner } from '../../../facades/announcements/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import { Card } from '../../shared/Card'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'

type BannerInput = Pick<Banner, 'active' | 'linkUrl' | 'text'>

/**
 * The installation's banner. It saves as it changes
 * (docs/standards/design-system.md → "Settings save as they change"): its
 * text and link when they are left, and **Show this banner to everyone** —
 * the consented act — when it is pressed. The route takes the whole banner,
 * so each write sends all three; a banner always has text, so an emptied one
 * is held with its rule under the field.
 */
export const BannerEditor = ({ banner }: { banner: Banner | null }) => {
  const { t } = useTranslation('announcements')
  const [text, setText] = useState(banner?.text ?? '')
  const [linkUrl, setLinkUrl] = useState(banner?.linkUrl ?? '')
  const [active, setActive] = useState(banner?.active ?? false)
  const [missingText, setMissingText] = useState(false)
  const save = useSaveBanner()
  // The banner as last written, so leaving a field nobody changed sends nothing.
  const held = useRef<BannerInput>({ active: banner?.active ?? false, linkUrl: banner?.linkUrl ?? null, text: banner?.text ?? '' })
  const autosave = useAutosave<BannerInput>(async (input) => {
    await save.mutateAsync(input)
    held.current = input
  }, () => {
    // Refused: the fields go back to the banner as it is stored.
    setText(held.current.text)
    setLinkUrl(held.current.linkUrl ?? '')
    setActive(held.current.active)
  })

  const commit = (change: Partial<BannerInput>) => {
    const input: BannerInput = { active, linkUrl: linkUrl.trim() || null, text: text.trim(), ...change }
    if (!input.text) {
      // Nothing is shown without words: the switch stays where the stored banner has it.
      setMissingText(true)
      setActive(held.current.active)
      return
    }
    setMissingText(false)
    const same = input.text === held.current.text && input.linkUrl === held.current.linkUrl
      && input.active === held.current.active
    if (same && autosave.state !== 'failed') return
    autosave.save(input)
  }
  const enter = (event: { key: string }) => {
    if (event.key === 'Enter') commit({})
  }

  return (
    <Section description={t('stripDescription')} title={t('stripTab')}>
      <Card className="grid max-w-2xl gap-4">
        <div className="grid min-w-0 gap-3">
          <FormField error={missingText ? t('stripTextRequired') : undefined} label={t('stripText')} required>
            <Input maxLength={240} onBlur={() => commit({})} onChange={(event) => setText(event.target.value)}
              onKeyDown={enter} value={text} />
          </FormField>
          <FormField help={t('linkHelp')} label={t('linkOptional')}>
            <Input onBlur={() => commit({})} onChange={(event) => setLinkUrl(event.target.value)} onKeyDown={enter}
              type="text" value={linkUrl} />
          </FormField>
          <SwitchRow checked={active} label={t('showEveryone')} onChange={(next) => {
            setActive(next)
            commit({ active: next })
          }} />
          <SaveStatus error={autosave.state === 'failed' ? t('stripSaveFailed') : null}
            onRetry={autosave.retry} state={autosave.state} />
        </div>
      </Card>
    </Section>
  )
}
