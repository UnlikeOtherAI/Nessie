import type { CrmField, SalesStage } from '@nessie/schemas'
import { lifecycleStageTone } from '../../facades/comms/lifecycle-stage'
import { Icon, type IconName } from '../primitives/icons'

const MARKS: Record<string, IconName> = {
  archive: 'archive',
  bolt: 'zap',
  briefcase: 'briefcase',
  check: 'check',
  'circle-check': 'circleCheck',
  clock: 'clock',
  flag: 'flag',
  handshake: 'handshake',
  heart: 'heart',
  seedling: 'sprout',
  star: 'star',
  tag: 'pricing',
  trophy: 'trophy',
  user: 'person',
  users: 'users',
}

const FACES: Record<NonNullable<SalesStage['mark']>, IconName> = {
  cancelled: 'annoyed',
  client: 'laugh',
  cold: 'meh',
  other: 'meh',
  prospect: 'smilePlus',
  rejected: 'frown',
  uncontacted: 'smile',
}

export type StageAppearance = Pick<CrmField['options'][number], 'icon' | 'color'> & {
  key: string
  mark?: SalesStage['mark']
}

/** The same mark and colour in pickers, lifecycle queues and contact navigation. */
export const LifecycleStageMark = ({ stage, size }: { stage: StageAppearance; size?: number }) => {
  const iconName: IconName = stage.mark
    ? FACES[stage.mark]
    : stage.icon && stage.icon !== 'signpost' && MARKS[stage.icon]
      ? MARKS[stage.icon]
      : 'lifecycleStage'
  return (
    <span
      className="clients-lifecycle-icon inline-flex shrink-0 items-center"
      data-stage-tone={lifecycleStageTone(stage.key)}
      style={{ width: size, height: size, ...(stage.color ? { color: stage.color } : {}) }}
    >
      <Icon name={iconName} />
    </span>
  )
}
