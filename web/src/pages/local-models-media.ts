import type { GuidePicture } from './guide-section'

// The screenshots shared by /local-ai and /docs/local-models: Nessie Computer's
// model server form and the agent's model list, captured from the real
// components over demo data (skills/product-docs/SKILL.md).

const media = (name: string, width: number, height: number, narrow?: GuidePicture): GuidePicture =>
  ({ height, narrow, src: `/media/local-models/${name}.webp`, width })

export const localModelsMedia = {
  picker: media('model-picker', 1280, 800, media('model-picker-phone', 780, 1688)),
  server: media('model-server', 1280, 800),
}
