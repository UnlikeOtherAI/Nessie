import type { AgentVisibility } from '@nessie/schemas'
import i18n from '../../i18n/i18n'
import { Icon } from '../primitives/icons'
import { Pill } from '../primitives/Pill'

type Props = {
  visibility: AgentVisibility
}

export const agentVisibilityLabel = (visibility: AgentVisibility): string =>
  i18n.isInitialized
    ? i18n.t(visibility === 'private' ? 'visibility.private' : 'visibility.shared', { ns: 'agents' })
    : visibility === 'private' ? 'Private' : 'Shared'

/** Text fallback for native selects, which cannot render the shared pill. */
export const agentSelectionLabel = (name: string, visibility: AgentVisibility): string =>
  `${name} — ${agentVisibilityLabel(visibility)}`

/** One visual identity marker everywhere an agent is selected by a person. */
export const AgentVisibilityPill = ({ visibility }: Props) => (
  <Pill radius="chip" size="sm" uppercase={false}>
    {visibility === 'private' ? (
      <Icon className="mr-1" name="lock" size="xs" />
    ) : null}
    {agentVisibilityLabel(visibility)}
  </Pill>
)
