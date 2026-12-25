import {
  mendPageColours, webPageFaults, withFilledDrawings, withWebPageAddresses, withWebPageBase, type WebPageAddresses,
} from '@nessie/knowledge'
import { documentPublicAdminOrigin } from '@nessie/team-admin/document-public-links'

/**
 * Where the pictures and fonts the designer may use are served, for a page that
 * is opened anywhere. The app's own address comes first: in production the
 * sign-in origin is the public site, which has neither.
 */
export const designAddresses = (): WebPageAddresses => {
  const origin = process.env.NESSIE_NATIVE_ADMIN_PUBLIC_URL?.trim() || documentPublicAdminOrigin()
  const at = (folder: string): string => origin ? new URL(`/${folder}/`, origin).href : `/${folder}/`
  return { fonts: at('newsletter-fonts'), pictures: at('newsletter-stock') }
}

/** The page as the designer means it: its files' addresses, its drawings in their frames and the shared style. */
export const drawDesignedPage = (asGiven: string, more = false): string =>
  withWebPageBase(withFilledDrawings(withWebPageAddresses(asGiven, designAddresses(), more)))

/** What the designer hears about a page beside its new revision. */
export type DesignNotes = {
  /** Colours that were moved so the words can be read. */
  mended?: string[]
  /** What a visitor would trip over, and only the designer can put right. */
  repair?: string[]
}

/**
 * The page as it is saved: drawn as the designer means it and, in a page written
 * `whole`, the colours moved to where they can be read. A colour in a smaller
 * change may be the person's own choice, so it is only pointed out.
 */
export const settleDesignedPage = (
  asGiven: string, before: string, whole: boolean,
): { html: string; notes: DesignNotes } => {
  const styled = drawDesignedPage(asGiven)
  const { html, mended } = whole ? mendPageColours(styled) : { html: styled, mended: [] }
  const repair = webPageFaults(html, before)
  return { html, notes: { ...(mended.length ? { mended } : {}), ...(repair.length ? { repair } : {}) } }
}
