import type { WebsiteChatIntake, WebsiteChatStartInput } from '@nessie/schemas'
import type { CommsWebVisitorFacts } from '@nessie/team-admin'

/*
 * A first message's pre-chat answers, held to what the widget's page asks for
 * (api.md → "Public routes"). The same rules the widget applies before it
 * sends (`validateIntake` in @nessie/website-chat), asked again here because
 * nothing a browser sends is trusted: a field the page asks for is present, a
 * name it does not ask for is absent, agreement the page requires is given.
 * An email is required only where the page requires one, and accepted
 * whenever a visitor offers it: the widget also asks for one while nobody can
 * answer, and who could answer may change between the page loading and the
 * first message, so a visitor is never refused for the form they were shown.
 * The ids the widget chooses are random
 * url-safe strings, and the page a visitor wrote from is a page of the
 * website the request came from: that address is shown to the team, so a
 * `javascript:` or another site's address never reaches it.
 */

/** What the widget's own ids are (`randomId` in @nessie/website-chat): a visitor id, a message's client id. */
export const isWidgetChosenId = (value: string): boolean => /^[A-Za-z0-9_-]{8,64}$/.test(value)

export type StartInputRefusal = {
  code: 'INTAKE_FIELD_REQUIRED' | 'INTAKE_FIELD_NOT_ASKED' | 'VALIDATION_ERROR'
  field: 'name' | 'email' | 'consentAcceptedAt' | 'visitorId' | 'pageUrl'
  message: string
}

const parsePage = (pageUrl: string): URL | null => {
  try {
    return new URL(pageUrl)
  } catch {
    return null
  }
}

export const visitorFactsFor = (
  input: WebsiteChatStartInput,
  widget: { intake: WebsiteChatIntake; origin: string },
): { facts: CommsWebVisitorFacts } | { refused: StartInputRefusal } => {
  const { intake } = widget
  if (!isWidgetChosenId(input.visitorId)) {
    return { refused: { code: 'VALIDATION_ERROR', field: 'visitorId', message: 'Not a visitor id this chat makes' } }
  }
  const page = parsePage(input.pageUrl)
  if (page?.origin !== widget.origin) {
    return { refused: { code: 'VALIDATION_ERROR', field: 'pageUrl', message: 'The page is not on this website' } }
  }
  if (intake.name === 'off' && input.name !== undefined) {
    return { refused: { code: 'INTAKE_FIELD_NOT_ASKED', field: 'name', message: 'This chat does not ask for a name' } }
  }
  if (intake.name === 'required' && input.name === undefined) {
    return { refused: { code: 'INTAKE_FIELD_REQUIRED', field: 'name', message: 'A name is required' } }
  }
  if (intake.email === 'required' && input.email === undefined) {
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
      // The page, never its query or fragment: a site's addresses often carry tokens or a person's details.
      pageUrl: `${page.origin}${page.pathname}`,
    },
  }
}
