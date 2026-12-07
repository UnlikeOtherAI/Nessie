import type { NewsletterBlockPlaceholders } from '@nessie/schemas/newsletter-email'

const KEYS = [
  'answer', 'button', 'caption', 'heading', 'label', 'month', 'name', 'question', 'role', 'text',
] as const satisfies ReadonlyArray<keyof NewsletterBlockPlaceholders>

/**
 * The words a fresh block starts with, in the reader's language
 * (`builder.placeholders`): the builder's new blocks, the layouts and the
 * presets all start from these.
 */
export const newsletterPlaceholders = (translate: (key: string) => string): NewsletterBlockPlaceholders =>
  Object.fromEntries(KEYS.map((key) => [key, translate(`builder.placeholders.${key}`)])) as NewsletterBlockPlaceholders
