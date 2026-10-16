import type { TFunction } from 'i18next'
import {
  WebsiteChatDomainSchema,
  type WebsiteChatPublicConfig,
  type WebsiteChatWidget,
} from '@nessie/schemas'

/*
 * The pure pieces of the website chat page: the snippet a person pastes,
 * the brief they hand an AI assistant, a domain's spelling, and the public
 * config the preview mounts the real widget with. No React, no network.
 */

/** The one line of code a website carries. */
export const buildWebsiteChatSnippet = (scriptUrl: string, key: string): string =>
  `<script src="${scriptUrl}" data-key="${key}" async></script>`

/** The API origin the widget talks to, read off the script's own address. */
export const websiteChatApiOrigin = (scriptUrl: string): string => new URL(scriptUrl).origin

/** A hostname as Allowed websites stores it, or null when it is not one. */
export const normaliseWebsiteChatDomain = (value: string): string | null => {
  const parsed = WebsiteChatDomainSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** A full web address, for the terms link. */
export const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * The widget's own rule for what it writes on the accent: white, or the
 * near-black when the colour is light enough that white would vanish on it.
 * Drawn here too so the mark picker paints each choice as the bubble will.
 */
export const markForeground = (accent: string): string => {
  const channel = (hex: string): number => {
    const value = parseInt(hex, 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(accent.slice(1, 3)) + 0.7152 * channel(accent.slice(3, 5))
    + 0.0722 * channel(accent.slice(5, 7))
  return luminance > 0.55 ? '#0b172a' : '#ffffff'
}

/** "5 minutes ago", in the reader's language, for a moment on the page. */
export const describeMomentAgo = (iso: string, locale: string, now = Date.now()): string => {
  const seconds = Math.round((Date.parse(iso) - now) / 1000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const absolute = Math.abs(seconds)
  if (absolute < 60) return format.format(Math.min(seconds, -1), 'second')
  if (absolute < 3600) return format.format(Math.round(seconds / 60), 'minute')
  if (absolute < 86400) return format.format(Math.round(seconds / 3600), 'hour')
  return format.format(Math.round(seconds / 86400), 'day')
}

/** The hostname of a refused origin, so one press adds exactly it. */
export const hostnameOfOrigin = (origin: string): string | null => {
  try {
    return new URL(origin).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * The brief for an AI assistant editing the site. It carries the snippet and
 * every rule the assistant must not guess, so a person can paste it into any
 * coding tool and get the bubble on the right pages.
 */
export const buildWebsiteChatInstallPrompt = (
  t: TFunction<'websiteChat'>,
  input: { corner: string; domains: readonly string[]; origin: string; snippet: string },
): string => t('install.prompt', {
  corner: input.corner,
  domains: input.domains.length > 0 ? input.domains.join(', ') : t('install.promptNoDomains'),
  origin: input.origin,
  snippet: input.snippet,
})

/**
 * What the preview hands the widget: the widget as the page holds it, the
 * team's name and the agent that replies automatically, if there is one. A
 * preview is always `live`; the offline state is a preview state of its own.
 */
export const websiteChatPreviewConfig = (
  widget: Pick<WebsiteChatWidget, 'appearance' | 'intake' | 'key' | 'teamName'>,
  agent: { name: string } | null,
): WebsiteChatPublicConfig => ({
  key: widget.key,
  appearance: widget.appearance,
  intake: widget.intake,
  responder: { teamName: widget.teamName, agent: agent ? { name: agent.name, avatarUrl: null } : null },
  availability: 'live',
})
