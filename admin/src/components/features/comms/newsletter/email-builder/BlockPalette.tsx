import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../../primitives/icons'
import { BLOCK_TYPES, type BlockType } from '../email-blocks'
import { writePayload } from './drag-payload'

export const BLOCK_ICONS: Record<BlockType, IconName> = {
  button: 'button', columns: 'columnsTwo', divider: 'minus', heading: 'heading', image: 'image', logo: 'team',
  spacer: 'spacer', text: 'textBlock',
}

/**
 * The blocks an email is made of, each one draggable onto the canvas and
 * pressable for a finger that cannot drag — a press adds it after the
 * selected block, or at the end.
 */
export const BlockPalette = ({ onAdd }: { onAdd: (type: BlockType) => void }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div className="grid gap-2">
      <p className="text-xs text-[color:var(--tx3)]">{t('builder.paletteHelp')}</p>
      <ul className="grid grid-cols-2 gap-2">
        {BLOCK_TYPES.map((type) => (
          <li key={type}>
            <button
              className="flex w-full cursor-grab flex-col items-center gap-1.5 rounded-md border border-[color:var(--sep)] bg-[color:var(--panel)] px-2 py-3 text-xs text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)] active:cursor-grabbing"
              draggable
              onClick={() => onAdd(type)}
              onDragStart={(event) => writePayload(event.dataTransfer, { kind: 'new', type })}
              title={t(`builder.blocks.${type}.help`)}
              type="button"
            >
              <Icon name={BLOCK_ICONS[type]} size="md" />
              {t(`builder.blocks.${type}.name`)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
