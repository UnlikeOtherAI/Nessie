import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionBar, createUsePuck, useGetPuck } from '@puckeditor/core'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { newsletterSlotHolds, type NewsletterBlockType } from '@nessie/schemas'

const usePuck = createUsePuck()

/**
 * Puck's name for the email itself as a place blocks go. A band's and a
 * card's is `<block id>:blocks`, a column's `<block id>:<side>`.
 */
export const ROOT_ZONE = 'root:default-zone'

/**
 * Whether a zone takes a block of this kind: the stored email's own rule
 * (`newsletterSlotHolds`). A `:blocks` zone is a Section's or a Card's, told
 * apart by the block that holds it.
 */
export const zoneHolds = (
  zone: string,
  type: NewsletterBlockType,
  holderOf: (id: string) => { type: string } | undefined,
): boolean => {
  if (zone === ROOT_ZONE) return newsletterSlotHolds({ container: 'root' }, type)
  const holder = holderOf(zone.split(':')[0] ?? '')?.type
  return newsletterSlotHolds({ container: holder === 'Card' ? 'card' : holder === 'Section' ? 'section' : 'column' }, type)
}

/**
 * The bar over the selected block: Puck's own (its name, duplicate, remove,
 * and the text's formatting) with Move up and Move down added, so a keyboard
 * or a finger can do what a mouse drags.
 */
export const BuilderActionBar = ({ children, label, parentAction }: {
  children: ReactNode
  label?: string
  parentAction: ReactNode
}) => {
  const { t } = useTranslation('commsNewsletter')
  const getPuck = useGetPuck()
  const at = usePuck((puck) => puck.appState.ui.itemSelector)
  // How many blocks share the selected one's place: the email's own, or one side of its columns.
  const siblings = usePuck((puck) => {
    const zone = puck.appState.ui.itemSelector?.zone ?? ROOT_ZONE
    if (zone === ROOT_ZONE) return puck.appState.data.content.length
    const [parentId = '', side = ''] = zone.split(':')
    const list: unknown = puck.getItemById(parentId)?.props[side]
    return Array.isArray(list) ? list.length : 0
  })
  const move = (by: -1 | 1) => {
    if (!at) return
    const zone = at.zone ?? ROOT_ZONE
    const { dispatch } = getPuck()
    dispatch({ destinationIndex: at.index + by, destinationZone: zone, sourceIndex: at.index, type: 'reorder' })
    dispatch({ type: 'setUi', ui: { itemSelector: { index: at.index + by, zone } } })
  }
  return (
    <ActionBar>
      <ActionBar.Group>
        {parentAction}
        {label ? <ActionBar.Label label={label} /> : null}
      </ActionBar.Group>
      <ActionBar.Group>
        <ActionBar.Action disabled={!at || at.index === 0} label={t('builder.moveUp')} onClick={() => move(-1)}>
          <ArrowUp size={16} />
        </ActionBar.Action>
        <ActionBar.Action disabled={!at || at.index >= siblings - 1} label={t('builder.moveDown')}
          onClick={() => move(1)}>
          <ArrowDown size={16} />
        </ActionBar.Action>
      </ActionBar.Group>
      <ActionBar.Group>{children}</ActionBar.Group>
    </ActionBar>
  )
}
