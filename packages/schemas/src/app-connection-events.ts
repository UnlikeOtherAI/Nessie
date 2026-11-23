import { z } from 'zod'

// Kept apart from `app-connection-request.ts` so the admin's start-up script,
// which parses every realtime event, carries this hint and nothing else of app
// setup (the request, card and catalogue schemas load with the card).
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/** Content-free socket invalidation; the presenter supplies all viewer-scoped state. */
export const AppConnectionUpdatedEventSchema = z.object({ requestId: z.string().uuid() }).strict()
