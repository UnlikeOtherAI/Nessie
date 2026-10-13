import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faFlag, faStar, faUser, faUsers, faHandshake, faHeart, faCheck, faCircleCheck,
  faBolt, faSeedling, faTrophy, faBriefcase, faClock, faBoxArchive, faTag,
} from '@fortawesome/free-solid-svg-icons'
import type { CrmField } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'
import { lifecycleStageTone } from './lifecycle-stage'

const MARKS = {
  flag: faFlag, star: faStar, user: faUser, users: faUsers, handshake: faHandshake,
  heart: faHeart, check: faCheck, 'circle-check': faCircleCheck, bolt: faBolt,
  seedling: faSeedling, trophy: faTrophy, briefcase: faBriefcase, clock: faClock,
  archive: faBoxArchive, tag: faTag,
}
export type StageAppearance = Pick<CrmField['options'][number], 'icon' | 'color'> & { key: string }

/** The same mark and colour in pickers, lifecycle queues and contact navigation. */
export const LifecycleStageMark = ({ stage, size }: { stage: StageAppearance; size?: number }) => (
  <span className="clients-lifecycle-icon inline-flex shrink-0 items-center" data-stage-tone={lifecycleStageTone(stage.key)}
    style={{ width: size, height: size, ...(stage.color ? { color: stage.color } : {}) }}>
    {stage.icon && stage.icon !== 'signpost'
      ? <FontAwesomeIcon aria-hidden="true" className="h-4 w-4" icon={MARKS[stage.icon]} />
      : <Icon name="lifecycleStage" />}
  </span>
)
