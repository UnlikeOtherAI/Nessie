import { identityTileRadius } from './identity-shape'
import { NATIVE_CHROME_PALETTE_SELECTOR } from './native-chrome-theme'
import { readNativeShellInfo } from './native-shell'
import { PROJECT_SHORTCUT_ARROW_PATH, PROJECT_SHORTCUT_ARROW_SIZE } from '../components/primitives/icons/registry'

export const PROJECT_FOLDER_PATH = 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z'

const roundedRect = (
  context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number,
) => {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.arcTo(x + width, y, x + width, y + height, radius)
  context.arcTo(x + width, y + height, x, y + height, radius)
  context.arcTo(x, y + height, x, y, radius)
  context.arcTo(x, y, x + width, y, radius)
  context.closePath()
}

/** A small, bounded native tab image; protected attachment URLs never leave the WebView. */
export const renderProjectTabIcon = async (imageUrl: string | null, emoji: string | null): Promise<string> => {
  const size = 24
  const canvas = document.createElement('canvas')
  canvas.width = size * 3
  canvas.height = size * 3
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Project icon canvas is unavailable')
  const android = readNativeShellInfo()?.platform === 'android'
  const probe = document.querySelector(android ? NATIVE_CHROME_PALETTE_SELECTOR : '.admin-frame')
  const palette = getComputedStyle(probe ?? document.documentElement)
  const colour = (name: string) => palette.getPropertyValue(name).trim()
  context.scale(3, 3)
  if (imageUrl) {
    const image = new Image()
    image.src = imageUrl
    await image.decode()
    const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight)
    context.save()
    roundedRect(context, 0, 0, size, size, identityTileRadius(size))
    context.clip()
    context.drawImage(image, (size - image.naturalWidth * scale) / 2,
      (size - image.naturalHeight * scale) / 2, image.naturalWidth * scale, image.naturalHeight * scale)
    context.restore()
  } else if (emoji) {
    context.font = '19px system-ui, "Apple Color Emoji", "Segoe UI Emoji"'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(emoji, size / 2, size / 2)
  } else {
    context.save()
    context.strokeStyle = colour(android ? '--tx3' : '--tx2')
    context.lineWidth = 1.8
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.stroke(new Path2D(PROJECT_FOLDER_PATH))
    context.restore()
  }
  context.fillStyle = colour('--panel')
  context.strokeStyle = colour('--sep')
  context.lineWidth = 0.5
  roundedRect(context, 16, 16, 8, 8, 2)
  context.fill()
  context.stroke()
  context.save()
  context.translate(17, 17)
  context.scale(PROJECT_SHORTCUT_ARROW_SIZE / 24, PROJECT_SHORTCUT_ARROW_SIZE / 24)
  context.strokeStyle = colour('--tx2')
  context.lineWidth = 3.5
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.stroke(new Path2D(PROJECT_SHORTCUT_ARROW_PATH))
  context.restore()
  return canvas.toDataURL('image/png')
}
