/** Every synthetic case, in the order the summary prints them. All content is invented. */
import type { Scenario } from '../types.js'
import { actionDoneCsInformal } from './action-done-cs-informal.js'
import { blockedPermission } from './blocked-permission.js'
import { correction } from './correction.js'
import { discussionExplain } from './discussion-explain.js'
import { explicitReferences } from './explicit-references.js'
import { googleNotConnected } from './google-not-connected.js'
import { greetingCs } from './greeting-cs.js'
import { quickCapabilityQuestion } from './quick-capability-question.js'
import { researchSubstantial } from './research-substantial.js'
import { statusBrief } from './status-brief.js'
import { statusEsInformal } from './status-es-informal.js'
import { toolFailure } from './tool-failure.js'
import { unattendedNothingNew } from './unattended-nothing-new.js'

export const SCENARIOS: readonly Scenario[] = [
  quickCapabilityQuestion,
  greetingCs,
  statusBrief,
  actionDoneCsInformal,
  correction,
  researchSubstantial,
  blockedPermission,
  toolFailure,
  googleNotConnected,
  discussionExplain,
  explicitReferences,
  statusEsInformal,
  unattendedNothingNew,
]
