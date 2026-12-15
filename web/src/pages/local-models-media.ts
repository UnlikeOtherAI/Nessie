import type { GuidePicture } from './guide-section'

// The screenshots shared by /local-ai and /docs/local-models: Nessie Computer's
// AI tab and its model server form, captured from the real console over the
// repository's fake host (executor/tray-windows/test) with demo data, at twice
// the density of its 640 by 680 window (skills/product-docs/SKILL.md).

const media = (name: string, width: number, height: number, narrow?: GuidePicture): GuidePicture =>
  ({ height, narrow, src: `/media/local-models/${name}.webp`, width })

export const localModelsMedia = {
  aiTab: media('ai-tab', 1280, 1360),
  server: media('model-server', 1280, 1360),
}
