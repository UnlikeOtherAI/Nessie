import { useTranslation } from 'react-i18next'
import { Drawer } from '@puckeditor/core'
import type { NewsletterBlockType } from '@nessie/schemas'

import { Icon } from '../../../../primitives/icons'
import { BLOCK_CATALOGUE, BLOCK_GROUPS, BLOCK_KEYS, blocksIn } from './block-catalogue'

/**
 * What a person writes with first, then what arranges it, then the elements
 * by what they are for, so thirty-one blocks stay findable.
 */
const GROUPS = BLOCK_GROUPS.map((key) => ({ key, types: blocksIn(key) }))

/**
 * The blocks an email is made of. Each one drags onto the canvas, and can be
 * pressed instead — a finger on a phone cannot drag out of a sheet, and a
 * keyboard cannot drag at all — which adds it after the selected block.
 */
export const BlockList = ({ narrow = false, onAdd }: {
  /** In a phone's sheet, where a block can only be pressed. */
  narrow?: boolean
  onAdd: (type: NewsletterBlockType) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-xs leading-snug text-[color:var(--tx3)]">
        {narrow ? t('builder.paletteHelpNarrow') : t('builder.paletteHelp')}
      </p>
      {GROUPS.map((group) => (
        <section className="flex min-w-0 flex-col gap-1.5" key={group.key}>
          <h3 className="text-xs font-medium text-[color:var(--tx3)]">{t(`builder.categories.${group.key}`)}</h3>
          <Drawer>
            {group.types.map((type) => (
              <Drawer.Item key={type} name={type}>
                {/* Not a <button>: a drag does not start on one, and this is dragged as often as pressed. */}
                {() => (
                  <div
                    className="mb-1.5 flex w-full cursor-grab items-center gap-3 rounded-md border border-[color:var(--sep)] bg-[color:var(--main)] px-3 py-2 text-left hover:border-[color:var(--border-strong)] active:cursor-grabbing"
                    onClick={() => onAdd(type)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      onAdd(type)
                    }}
                    role="button"
                    tabIndex={0}
                  >
                    <span className="text-[color:var(--tx2)]"><Icon name={BLOCK_CATALOGUE[type].icon} size="md" /></span>
                    <span className="min-w-0">
                      <span className="block text-sm text-[color:var(--tx)]">{t(`builder.blocks.${BLOCK_KEYS[type]}.name`)}</span>
                      <span className="block truncate text-xs text-[color:var(--tx3)]">
                        {t(`builder.blocks.${BLOCK_KEYS[type]}.help`)}
                      </span>
                    </span>
                  </div>
                )}
              </Drawer.Item>
            ))}
          </Drawer>
        </section>
      ))}
    </div>
  )
}
