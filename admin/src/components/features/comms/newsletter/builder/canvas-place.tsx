import { createContext, useContext } from 'react'
import {
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterCardColor,
  newsletterSurfaceTextColor,
  type NewsletterEmailStyle,
  type NewsletterRenderContext,
} from '@nessie/schemas'

/**
 * Where a block sits on the canvas, as the sent email works it out
 * (`newsletter-email-render.ts`): the colour under it, the text colour that
 * reads there, the room it has, and whether that room has no space of its own
 * (`flush`). The email itself, a Section, a Card and a column drawn as a card
 * each set it for what they hold, so a block's automatic colours are the ones
 * it will arrive in.
 */
export type CanvasPlace = {
  flush: boolean
  /** The room in pixels, as the renderer is given it. */
  room: number
  /** Directly in the email, outside every block that holds others. */
  root: boolean
  surface: string
  text: string
}

/** What the canvas knows beyond the document: whose email it is and where its pictures are. */
export type CanvasContext = {
  /** The words of an empty picture frame. */
  labels: { noPicture: string }
  logoUrl: string | null
  pictureUrl: (pictureId: string) => string | null
  /** What the email's own renderer is given to draw a block here: the preview's, with the admin's own origin. */
  render: NewsletterRenderContext
  teamName: string
}

const EmailStyleValue = createContext<NewsletterEmailStyle>(NEWSLETTER_DEFAULT_STYLE)
export const EmailStyleProvider = EmailStyleValue.Provider
export const useEmailStyle = (): NewsletterEmailStyle => useContext(EmailStyleValue)

const PlaceValue = createContext<CanvasPlace | null>(null)
export const PlaceProvider = PlaceValue.Provider

/** The email's own card: its colour, the email's text colour, and the room between its margins. */
export const rootPlace = (style: NewsletterEmailStyle): CanvasPlace => ({
  flush: false, room: M.width - M.cardPadding * 2, root: true, surface: newsletterCardColor(style),
  text: style.textColor,
})

export const usePlace = (): CanvasPlace => {
  const style = useEmailStyle()
  return useContext(PlaceValue) ?? rootPlace(style)
}

/** The place inside something with a colour of its own (or none: the colour under it shows through). */
export const placeInside = (input: {
  background: string | undefined
  flush: boolean
  outer: CanvasPlace
  room: number
  style: NewsletterEmailStyle
}): CanvasPlace => ({
  flush: input.flush,
  room: Math.round(input.room),
  root: false,
  surface: input.background ?? input.outer.surface,
  text: input.background ? newsletterSurfaceTextColor(input.style, input.background) : input.outer.text,
})
