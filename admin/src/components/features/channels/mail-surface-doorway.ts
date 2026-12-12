import { MailSurfaceDoorwayMetadataSchema, type MailSurfaceDoorwayMetadata } from '@nessie/schemas'

export type MailSurfaceDoorway = MailSurfaceDoorwayMetadata

/** A message's pointer to mail: identifiers only, never content. Reading it loads none of the mail screens. */
export const readMailSurfaceDoorway = (metadata: Record<string, unknown> | undefined): MailSurfaceDoorway | null => {
  const parsed = MailSurfaceDoorwayMetadataSchema.safeParse(metadata?.mailSurfaceDoorway)
  return parsed.success ? parsed.data : null
}

/** A doorway that names conversations is drawn as the email card; any other is the Open mail row. */
export const mailDoorwayShowsEmails = (doorway: MailSurfaceDoorway): boolean =>
  doorway.mode === 'thread' || Boolean(doorway.threadIds?.length)
