import './portrait-style.css'
import { useTranslation } from 'react-i18next'

import { IdentityTile } from '../../primitives/IdentityTile'
import { Icon } from '../../primitives/icons'
import {
  CUSTOM_PORTRAIT_EXAMPLE,
  PORTRAIT_CHOICES,
  PORTRAIT_EXAMPLES,
  type PortraitChoice,
  type PortraitExample,
} from './portrait-styles'

/** The corner the example tiles take; they are drawn fluid, so the radius is fixed to one size's. */
const EXAMPLE_TILE_PX = 72

const ExampleTile = ({ example }: { example: PortraitExample }) => (
  <IdentityTile
    background={example.background}
    fallback={{ glyph: '', kind: 'glyph' }}
    imageUrl={example.src}
    label=""
    size={EXAMPLE_TILE_PX}
    style={{ aspectRatio: '1', height: 'auto', width: '100%' }}
  />
)

/**
 * The portrait styles as pictures: each house style shows two of its own
 * portraits on two different tile colours, because an agent's background is
 * its own and no style comes with one. Custom shows its placeholder beside an
 * empty tile with a pencil, for the style nobody has described yet.
 *
 * It is the theme strip's control (`settings-theme-choices`) at portrait size:
 * a radiogroup of pictures, and pressing one is the choice.
 */
export const PortraitStyleChoices = ({ disabled, label, onChoose, value }: {
  disabled: boolean
  label: string
  onChoose: (choice: PortraitChoice) => void
  value: PortraitChoice
}) => {
  const { t } = useTranslation('settings')
  return (
    <div aria-label={label} className="portrait-style-choices" role="radiogroup">
      {PORTRAIT_CHOICES.map((choice) => (
        <button
          aria-checked={value === choice}
          className="portrait-style-choice"
          data-portrait-style={choice}
          disabled={disabled}
          key={choice}
          onClick={() => onChoose(choice)}
          role="radio"
          type="button"
        >
          <span aria-hidden="true" className="portrait-style-examples">
            {choice === 'custom' ? (
              <>
                <ExampleTile example={CUSTOM_PORTRAIT_EXAMPLE} />
                <span className="portrait-style-blank"><Icon name="pencil" /></span>
              </>
            ) : PORTRAIT_EXAMPLES[choice].map((example) => (
              <ExampleTile example={example} key={example.src} />
            ))}
          </span>
          <span className="portrait-style-name">
            <span className="min-w-0">{t(`portraits.styles.${choice}.name`)}</span>
            {value === choice ? <Icon className="portrait-style-check" name="check" size="sm" /> : null}
          </span>
          <span className="portrait-style-hint">{t(`portraits.styles.${choice}.hint`)}</span>
        </button>
      ))}
    </div>
  )
}
