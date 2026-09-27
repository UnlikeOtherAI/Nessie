import type { AccountStatus } from '@nessie/schemas'

import { Pill } from '../../primitives/Pill'
import { statusWordLabel, STATUS_WORD_TONE } from './account-presentation'

/** One of the five words; its sentence rides on the title and is shown beside it where there is room. */
export const AccountStatusPill = ({ status }: { status: AccountStatus }) => (
  <Pill
    height="control"
    title={status.sentence}
    tone={STATUS_WORD_TONE[status.word]}
    uppercase={false}
  >
    {statusWordLabel(status.word)}
  </Pill>
)
