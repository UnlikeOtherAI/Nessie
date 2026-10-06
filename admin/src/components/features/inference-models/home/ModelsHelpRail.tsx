import { HelpRail, HelpRailGuideLink, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'
import type { ModelsScope } from './models-home-model'

export const MODELS_GUIDE_HREF = 'https://nessie.works/docs/ai-models'

/**
 * The side column of Admin › AI models: what the page decides, who decides
 * what, where the organisation ends and the team begins, and what the status
 * words mean. It never repeats the page.
 */
export const ModelsHelpRail = ({ onClose, scope }: { onClose: () => void; scope: ModelsScope }) => (
  <HelpRail id="models-help-heading" onClose={onClose}>
    <HelpRailSection title="What this page decides">
      Which AI models the agents here may run on. Every model this Nessie can reach is on until someone switches it
      off; a model that is off disappears from the choices people get when they set up an agent. Agents already on it
      keep working, so the In use column tells you who to move first.
    </HelpRailSection>
    <HelpRailSection title="Organisation and team">
      {scope.kind === 'organisation'
        ? 'The organisation decides what may be used at all. A team can switch off more for itself, but never turn on what the organisation turned off. The team shown beside Organisation is the one you are working in.'
        : `${scope.teamName} can only narrow what the organisation allows: switch off models this team should not use. Anything the organisation turned off is not listed here.`}
    </HelpRailSection>
    <HelpRailSection title="Simple choices and profiles">
      Simple choices turn model names into up to five plain levels, cheapest first, that people pick when they set up
      an agent. A model profile is a model chosen for a kind of work, with a note on when to use it, that anyone in the
      organisation can pick for a task. Neither can make a switched-off model usable.
    </HelpRailSection>
    <HelpRailSection title="What the words mean">
      <HelpRailTerms
        terms={[
          { meaning: 'agents here may run on it, and people are offered it.', term: 'Available' },
          { meaning: 'hidden from new agents; the ones already on it keep working.', term: 'Off' },
          { meaning: 'how many agents run on it now. Press the number to see them.', term: 'In use' },
          { meaning: 'sends one real “Hi” to the model and shows its answer. It spends credits.', term: 'Test' },
        ]}
      />
    </HelpRailSection>
    <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
  </HelpRail>
)
