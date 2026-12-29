import { compileDevModelPreferencesPrompt, type DevModelPreferencesPreviewBodySchema }
  from '@nessie/schemas/dev-model-preferences'
import type { z } from 'zod'
import type { readDevModelPreferences } from './dev-model-preferences.js'

/** The compiler's catalog: the response's own catalogModels, or built from the available models. */
const catalogForCompiler = (view: Awaited<ReturnType<typeof readDevModelPreferences>>) =>
  view.catalogModels && Object.keys(view.catalogModels).length > 0
    ? view.catalogModels
    : Object.fromEntries(view.availableModels.map((model) => [model.slug, {
      slug: model.slug,
      displayName: model.displayName,
      vendor: model.vendor,
      kind: model.kind,
      efforts: model.efforts,
      lastSeenAt: model.lastSeenAt,
      ...(model.where ? { where: model.where } : {}),
    }]))

export const previewDevModels = (
  view: Awaited<ReturnType<typeof readDevModelPreferences>>,
  body: z.infer<typeof DevModelPreferencesPreviewBodySchema>,
) => ({ prompt: compileDevModelPreferencesPrompt(body.rows, catalogForCompiler(view)).prompt })
