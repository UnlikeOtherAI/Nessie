import type { IconName } from '../theme/icons.generated'
import { NessieIcon } from '../theme/primitives'
import type { NessieIconSize } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import type { Palette } from '../theme/tokens.generated'
import { NessieBrandMark } from './NessieBrandMark'

/** The faces a stage of a pipeline may wear. */
export type NessieFace = 'smile' | 'smilePlus' | 'laugh' | 'meh' | 'frown' | 'annoyed'

/** How a stage looks: a face or an icon, in the stage's own colour when it has one and the tone otherwise. */
export type NessieStage = { face?: NessieFace; icon?: IconName; color?: string; tone?: NessieTone }

const faces = {
  smile: 'faceSmile',
  smilePlus: 'faceSmilePlus',
  laugh: 'faceLaugh',
  meh: 'faceMeh',
  frown: 'faceFrown',
  annoyed: 'faceAnnoyed',
} as const

export function stageTint(palette: Palette, stage: NessieStage): string {
  if (stage.color) return stage.color
  return !stage.tone || stage.tone === 'neutral' ? palette.inkSubtle : palette[stage.tone]
}

/**
 * The mark of one stage, the same in pickers, lists, menus and pills. Give it a `label` where the stage's name
 * is not printed beside it.
 */
export function NessieStageMark(props: { stage: NessieStage; size?: NessieIconSize; label?: string }) {
  const tint = stageTint(useNessiePalette(), props.stage)
  const { face, icon = 'lifecycleStage' } = props.stage
  return face ? (
    <NessieBrandMark name={faces[face]} size={props.size} tint={tint} label={props.label} />
  ) : (
    <NessieIcon name={icon} size={props.size} tint={tint} label={props.label} />
  )
}
