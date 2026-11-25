import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

import { ContextMenu } from './ContextMenu'
import { useContextMenu } from './useContextMenu'
import type { IconName } from '../primitives/icons'

type ContextAction = {
  disabled?: boolean
  icon?: IconName
  id: string
  label: string
  onPress: () => void
}

export const useContextAction = (label: string, action?: ContextAction) => {
  const { pathname } = useLocation()
  const { anchor, close, triggerPropsFor } = useContextMenu()
  const returnFocusRef = useRef<HTMLElement | null>(null)
  useEffect(close, [close, pathname])

  return {
    gestures: action ? triggerPropsFor((element) => { returnFocusRef.current = element }) : undefined,
    menu: action && anchor ? (
      <ContextMenu
        anchor={anchor}
        items={[{
          disabled: action.disabled,
          iconName: action.icon,
          id: action.id,
          kind: 'item',
          label: action.label,
          onSelect: action.onPress,
        }]}
        label={label}
        onClose={close}
        returnFocusRef={returnFocusRef}
      />
    ) : null,
  }
}
