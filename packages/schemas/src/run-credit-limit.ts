import { z } from 'zod'

// Kept apart from `jobs.ts` so the agent record, which the admin's start-up
// script parses, carries this one field's shape and not every job payload.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/** An exact UOA credit cap selected before a native run is admitted. */
// Agent defaults are stored as DECIMAL(20,6); rejecting a wider public value
// before admission avoids a cap that cannot be frozen in the product database.
export const RunCreditLimitSchema = z.string()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/)
  .refine((value) => value.split('.')[0]!.length <= 14)
