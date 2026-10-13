import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../../primitives/icons'
import { ChoiceGroup } from '../../../../shared/ChoiceGroup'
import { Input, Textarea } from '../../../../shared/FormControls'
import { FormField } from '../../../../shared/FormField'
import { SectionLabel } from '../../../../primitives/SectionLabel'
import type { Align, EmailBlock, EmailStyle } from '../email-blocks'
import type { Picture } from '../newsletter-mock-data'
import type { PicturesFolder } from '../newsletter-model'
import { PictureFrame } from './EmailRender'
import { FontPicker } from './FontPicker'
import { PicturePicker } from './PicturePicker'

const ALIGNS: Align[] = ['left', 'center', 'right']

type Patch = Record<string, unknown>

const AlignChoice = ({ onChange, value }: { onChange: (align: Align) => void; value: Align }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <ChoiceGroup label={t('builder.settings.align')} onChange={onChange}
      options={ALIGNS.map((align) => ({ label: t(`builder.settings.aligns.${align}`), value: align }))} value={value} variant="inline" />
  )
}

/** One colour: the swatch and its hex, since a brand colour is typed as often as it is picked. */
const ColourField = ({ label, onChange, value }: { label: string; onChange: (hex: string) => void; value: string }) => (
  <FormField label={label}>
    <div className="flex items-center gap-2">
      <input aria-label={label} className="h-9 w-12 cursor-pointer rounded border border-[color:var(--sep)] bg-transparent p-0.5"
        onChange={(event) => onChange(event.target.value)} type="color" value={value} />
      <Input maxLength={7} mono size="compact" value={value}
        onChange={(event) => { if (/^#[0-9a-fA-F]{6}$/.test(event.target.value)) onChange(event.target.value) }} />
    </div>
  </FormField>
)

/** The email's font and colours: what every block inherits. */
export const EmailStyleSettings = ({ onChange, style }: {
  onChange: (patch: Partial<EmailStyle>) => void
  style: EmailStyle
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div className="grid gap-4">
      <FontPicker onChange={(fontFamily) => onChange({ fontFamily })} value={style.fontFamily} />
      <ColourField label={t('builder.style.textColor')} onChange={(textColor) => onChange({ textColor })} value={style.textColor} />
      <ColourField label={t('builder.style.accentColor')} onChange={(accentColor) => onChange({ accentColor })} value={style.accentColor} />
      <ColourField label={t('builder.style.backgroundColor')} onChange={(backgroundColor) => onChange({ backgroundColor })} value={style.backgroundColor} />
    </div>
  )
}

/**
 * The selected block's own settings — only the fields that block has, in the
 * words of what they change — and Back to the blocks above them.
 */
export const BlockSettings = ({ block, folder, onBack, onChange, onUpload, pictures }: {
  block: EmailBlock
  folder: PicturesFolder | null
  onBack: () => void
  onChange: (patch: Patch) => void
  onUpload: (name: string) => string
  pictures: readonly Picture[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [picking, setPicking] = useState(false)
  const fields = () => {
    switch (block.type) {
      case 'logo':
        return (
          <>
            <p className="text-sm text-[color:var(--tx2)]">{t('builder.settings.logoHelp')}</p>
            <ChoiceGroup label={t('builder.settings.size')} onChange={(size) => onChange({ size })}
              options={(['sm', 'md', 'lg'] as const).map((size) => ({ label: t(`builder.settings.sizes.${size}`), value: size }))}
              value={block.size} variant="inline" />
            <AlignChoice onChange={(align) => onChange({ align })} value={block.align} />
          </>
        )
      case 'heading':
        return (
          <>
            <FormField label={t('builder.settings.text')}>
              <Textarea onChange={(event) => onChange({ text: event.target.value })} rows={2} value={block.text} />
            </FormField>
            <ChoiceGroup label={t('builder.settings.level')} onChange={(level) => onChange({ level: Number(level) })}
              options={[{ label: t('builder.settings.levels.1'), value: '1' }, { label: t('builder.settings.levels.2'), value: '2' }]}
              value={String(block.level)} variant="inline" />
            <AlignChoice onChange={(align) => onChange({ align })} value={block.align} />
          </>
        )
      case 'text':
        return (
          <>
            <FormField label={t('builder.settings.text')}>
              <Textarea onChange={(event) => onChange({ text: event.target.value })} rows={6} value={block.text} />
            </FormField>
            <AlignChoice onChange={(align) => onChange({ align })} value={block.align} />
          </>
        )
      case 'image': {
        const picture = pictures.find((row) => row.id === block.pictureId) ?? null
        return (
          <>
            <div className="grid gap-2">
              <PictureFrame alt={block.alt} height={96} picture={picture} />
              <button className="admin-button admin-button-secondary admin-button-compact justify-self-start" onClick={() => setPicking(true)} type="button">
                {t(picture ? 'builder.settings.changePicture' : 'builder.settings.choosePicture')}
              </button>
              {folder ? <p className="text-xs text-[color:var(--tx3)]">{t('builder.settings.pictureFolder', { path: folder.path })}</p> : null}
            </div>
            <FormField help={t('builder.settings.altHelp')} label={t('builder.settings.alt')}>
              <Input maxLength={200} onChange={(event) => onChange({ alt: event.target.value })} value={block.alt} />
            </FormField>
            <FormField help={t('builder.settings.linkHelp')} label={t('builder.settings.link')}>
              <Input inputMode="url" onChange={(event) => onChange({ link: event.target.value })} placeholder="https://" value={block.link} />
            </FormField>
            <ChoiceGroup label={t('builder.settings.width')} onChange={(width) => onChange({ width })}
              options={[{ label: t('builder.settings.widths.full'), value: 'full' }, { label: t('builder.settings.widths.half'), value: 'half' }]}
              value={block.width} variant="inline" />
            <AlignChoice onChange={(align) => onChange({ align })} value={block.align} />
            <PicturePicker folder={folder} onClose={() => setPicking(false)}
              onPick={(pictureId) => { onChange({ pictureId }); setPicking(false) }}
              onUpload={(name) => { onChange({ pictureId: onUpload(name) }); setPicking(false) }}
              open={picking} pictures={pictures} />
          </>
        )
      }
      case 'button':
        return (
          <>
            <FormField label={t('builder.settings.label')}>
              <Input maxLength={80} onChange={(event) => onChange({ label: event.target.value })} value={block.label} />
            </FormField>
            <FormField help={t('builder.settings.urlHelp')} label={t('builder.settings.url')}>
              <Input inputMode="url" onChange={(event) => onChange({ url: event.target.value })} placeholder="https://" value={block.url} />
            </FormField>
            <AlignChoice onChange={(align) => onChange({ align })} value={block.align} />
          </>
        )
      case 'columns':
        return <p className="text-sm text-[color:var(--tx2)]">{t('builder.settings.columnsHelp')}</p>
      case 'divider':
        return <p className="text-sm text-[color:var(--tx2)]">{t('builder.settings.dividerHelp')}</p>
      case 'spacer':
        return (
          <ChoiceGroup label={t('builder.settings.height')} onChange={(height) => onChange({ height })}
            options={(['sm', 'md', 'lg'] as const).map((height) => ({ label: t(`builder.settings.sizes.${height}`), value: height }))}
            value={block.height} variant="inline" />
        )
    }
  }
  return (
    <div className="grid gap-4">
      <button className="inline-flex items-center gap-1 justify-self-start text-sm text-[color:var(--lnk)] hover:underline" onClick={onBack} type="button">
        <Icon name="arrowLeft" size="sm" />
        {t('builder.settings.back')}
      </button>
      <SectionLabel size="sm">{t(`builder.blocks.${block.type}.name`)}</SectionLabel>
      {fields()}
    </div>
  )
}
