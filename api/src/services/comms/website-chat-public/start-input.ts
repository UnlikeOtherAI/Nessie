import type { WebsiteChatAvailability, WebsiteChatIntake, WebsiteChatStartInput } from '@nessie/schemas'
import type { CommsWebVisitorFacts } from '@nessie/team-admin'

/*
 * A first message's pre-chat answers, held to what the widget's page asks for
 * (api.md → "Public routes"). The same rules the widget applies before it
 * sends (`validateIntake` in @nessie/website-chat), asked again here because
 * nothing a browser sends is trusted: a field the page asks for is present, a
 * field it does not ask for is absent, agreement the page requires is given,
 * and while nobody can answer (`leave_message`) an email is how the team
 * answers later, so it is required.
 */

export type StartInputRefusal = {
  code: 'INTAKE_FIELD_REQUIRED' | 'INTAKE_FIELD_NOT_ASKED'
  field: 'name' | 'email' | 'consentAcceptedAt'
  message: string
}

export const visitorFactsFor = (
  input: WebsiteChatStartInput,
  intake: WebsiteChatIntake,
  availability: WebsiteChatAvailability,
): { facts: CommsWebVisitorFacts } | { refused: StartInputRefusal } => {
  const offline = availability === 'leave_message'
  if (intake.name === 'off' && input.name !== undefined) {
    return { refused: { code: 'INTAKE_FIELD_NOT_ASKED', field: 'name', message: 'This chat does not ask for a name' } }
  }
  if (intake.name === 'required' && input.name === undefined) {
    return { refused: { code: 'INTAKE_FIELD_REQUIRED', field: 'name', message: 'A name is required' } }
  }
  if (intake.email === 'off' && !offline && input.email !== undefined) {
    return { refused: { code: 'INTAKE_FIELD_NOT_ASKED', field: 'email', message: 'This chat does not ask for an email' } }
  }
  if ((intake.email === 'required' || offline) && input.email === undefined) {
    return { refused: { code: 'INTAKE_FIELD_REQUIRED', field: 'email', message: 'An email is required' } }
  }
  if (intake.consent.required && input.consentAcceptedAt === undefined) {
    return {
      refused: { code: 'INTAKE_FIELD_REQUIRED', field: 'consentAcceptedAt', message: 'Agreement to the terms is required' },
    }
  }
  return {
    facts: {
      visitorId: input.visitorId,
      name: input.name,
      email: input.email?.trim().toLowerCase(),
      // Recorded only where the page asked for it, with the terms it linked to then.
      consent: intake.consent.required ? { url: intake.consent.url } : undefined,
      pageUrl: input.pageUrl,
    },
  }
}
