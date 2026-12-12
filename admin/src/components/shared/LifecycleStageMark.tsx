import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faFlag, faStar, faUser, faUsers, faHandshake, faHeart, faCheck, faCircleCheck,
  faBolt, faSeedling, faTrophy, faBriefcase, faClock, faBoxArchive, faTag,
  faFaceSmile, faFaceMeh, faFaceGrinWink, faFaceGrinBeam, faFaceFrown, faFaceSadTear, faFaceMehBlank,
} from '@fortawesome/free-solid-svg-icons'
import type { CrmField, SalesStage } from '@nessie/schemas'
import { Icon } from '../primitives/icons'
import { lifecycleStageTone } from '../../facades/comms/lifecycle-stage'

const MARKS = {
  flag: faFlag, star: faStar, user: faUser, users: faUsers, handshake: faHandshake,
  heart: faHeart, check: faCheck, 'circle-check': faCircleCheck, bolt: faBolt,
  seedling: faSeedling, trophy: faTrophy, briefcase: faBriefcase, clock: faClock,
  archive: faBoxArchive, tag: faTag,
}
const FACES = { uncontacted: faFaceSmile, cold: faFaceMeh, prospect: faFaceGrinWink, client: faFaceGrinBeam,
  rejected: faFaceFrown, cancelled: faFaceSadTear, other: faFaceMehBlank }
export type StageAppearance = Pick<CrmField['options'][number], 'icon' | 'color'> & { key: string; mark?: SalesStage['mark'] }

/** The same mark and colour in pickers, lifecycle queues and contact navigation. */
export const LifecycleStageMark = ({ stage, size }: { stage: StageAppearance; size?: number }) => (
  <span className="clients-lifecycle-icon inline-flex shrink-0 items-center" data-stage-tone={lifecycleStageTone(stage.key)}
    style={{ width: size, height: size, ...(stage.color ? { color: stage.color } : {}) }}>
    {stage.mark ? <FontAwesomeIcon aria-hidden="true" className="h-4 w-4" icon={FACES[stage.mark]} />
      : stage.icon && stage.icon !== 'signpost'
      ? <FontAwesomeIcon aria-hidden="true" className="h-4 w-4" icon={MARKS[stage.icon]} />
      : <Icon name="lifecycleStage" />}
  </span>
)
