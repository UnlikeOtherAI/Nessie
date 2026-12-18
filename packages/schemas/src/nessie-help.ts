import { z } from 'zod'

import { AppPageSchema, isAppPagePath } from './app-pages.js'

/**
 * Help with Nessie itself: what the published guide says and which page to
 * open. One read for agents (`nessie_help`), the page assistant and any
 * program (docs/standards/help-and-navigation.md).
 */
export const NESSIE_HELP_TOOL = 'nessie_help'
export const NESSIE_OPEN_PAGE_TOOL = 'nessie_open_page'

/**
 * Every agent's one line on questions about Nessie. Like the report line, it
 * names the tools without depending on them, so the shared prompt anchor is the
 * same whether or not a run holds them.
 */
export const NESSIE_HELP_INSTRUCTION = 'When someone asks how to do something in Nessie, or where it is, read '
  + 'nessie_help if you hold it before you answer: never describe menus or buttons from memory. Give the steps in '
  + 'their language with the names the guide uses, link the page as [name](/path), and say who can do it if not '
  + 'everybody can. Then offer to do it if you have the tool and permission, otherwise offer to open the form '
  + 'or page. Call nessie_open_page when asked or when they agree. For team invitations offer to open Invite people '
  + '(/admin/people?invite=1) so they can choose and send. A how-to question never authorizes a send.'

export const NessieHelpInputSchema = z.object({
  /** What the person wants to do, in a few English words. */
  query: z.string().trim().min(1).max(300).optional(),
  /** A section or page of the guide an earlier answer named: `people#invite-someone`. */
  section: z.string().trim().min(1).max(200).optional(),
  /** The language of the person asking, as a BCP 47 tag. */
  language: z.string().trim().min(2).max(35).optional(),
}).strict()
export type NessieHelpInput = z.infer<typeof NessieHelpInputSchema>

export const NessieHelpSectionSchema = z.object({
  id: z.string(),
  page: z.string(),
  heading: z.string(),
  text: z.string(),
  url: z.string().url(),
  /** There is more on this in the guide: read it with `section`, or open `url`. */
  truncated: z.literal(true).optional(),
})
export type NessieHelpSection = z.infer<typeof NessieHelpSectionSchema>

export const NessieHelpHeadingSchema = NessieHelpSectionSchema.pick({ id: true, page: true, heading: true })

export const NessieHelpResultSchema = z.object({
  /** The guide's language: the one asked for, or English when it has no such edition. */
  language: z.string(),
  /** The sections that answer best, with their words. */
  guide: z.array(NessieHelpSectionSchema),
  /** Other sections that may help, or the contents of the page that was read. */
  more: z.array(NessieHelpHeadingSchema),
  /** Pages of the app to open, best first. Names and menus as the English app shows them. */
  pages: z.array(AppPageSchema),
  /** False when the guide could not be read: `pages` still answers. */
  guideAvailable: z.boolean(),
})
export type NessieHelpResult = z.infer<typeof NessieHelpResultSchema>

export const NessieOpenPageInputSchema = z.object({
  page: z.string().trim().refine(isAppPagePath, 'Give an address inside Nessie that nessie_help or a link returned, such as /admin/people.'),
}).strict()
export type NessieOpenPageInput = z.infer<typeof NessieOpenPageInputSchema>
