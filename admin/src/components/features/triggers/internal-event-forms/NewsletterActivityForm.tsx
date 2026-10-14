import type { InternalEventFormProps } from './index'
import { InternalEventInstructionsField, instructionsOf, withInstructions } from './InternalEventInstructionsField'

/**
 * The newsletter follow-up agent's one setting (docs/standards/newsletter.md →
 * "Follow-up"): what to do with what recipients did. Which campaigns it hears
 * of is chosen in Clients › Newsletter, so there is nothing else to ask here.
 * It posts `{ instructions? }`.
 */
export const NewsletterActivityForm = ({ errors, onChange, values }: InternalEventFormProps) => (
  <InternalEventInstructionsField
    error={errors['instructions']}
    id="newsletter-activity-instructions"
    onChange={(general) => onChange(withInstructions(values, general))}
    value={instructionsOf(values)}
  />
)
