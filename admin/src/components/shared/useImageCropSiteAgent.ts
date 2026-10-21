import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useSiteAgentCapabilities } from '../../hooks/useSiteAgentCapabilities'
import { siteAgentElementInView } from '../../lib/site-agent-element-refs'

/** The dialog's own pan owner clamps both pointer and agent changes to the same crop bounds. */
export const useImageCropSiteAgent = (root: RefObject<HTMLDivElement | null>, input: {
  file: File; loaded: boolean; busy: boolean; zoom: number; x: number; y: number; maxX: number; maxY: number
  pan: (next: { x: number; y: number }) => void
}) => {
  const lease = useRef<string | null>(null)
  const location = useLocation()
  useLayoutEffect(() => { lease.current = null }, [input.file, input.loaded, input.busy,
    input.zoom, input.x, input.y, input.maxX, input.maxY, location.key])
  const available = () => root.current && input.loaded && siteAgentElementInView(root.current, root.current)
  const annotations = (readOnlyHint: boolean) => ({ readOnlyHint,
    consequentialHint: !readOnlyHint, untrustedContentHint: true })
  useSiteAgentCapabilities(root, [{
    name: 'image_crop_inspect', description: 'Inspect the visible crop dialog and its pan bounds in stage pixels. '
      + 'The reference expires when the image, zoom, crop or busy state changes. Save uses the normal dialog button.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: annotations(true),
    execute: () => {
      if (!available()) return { status: 'failed', error: 'current_loaded_crop_required' }
      lease.current = crypto.randomUUID()
      return { status: 'observed', ref: lease.current, x: input.x, y: input.y,
        zoom: input.zoom, maxX: input.maxX, maxY: input.maxY, readOnly: input.busy }
    },
  }, ...(!input.busy ? [{
    name: 'image_crop_pan', description: 'Pan the inspected crop to stage-pixel offsets. '
      + 'The existing drag owner clamps the position; this edits the preview and does not save the image.',
    inputSchema: { type: 'object', properties: {
      ref: { type: 'string', minLength: 1, maxLength: 80 },
      x: { type: 'number', minimum: -100000, maximum: 100000 },
      y: { type: 'number', minimum: -100000, maximum: 100000 },
    }, required: ['ref', 'x', 'y'], additionalProperties: false }, annotations: annotations(false),
    execute: (args: Record<string, unknown>) => {
      if (!available() || input.busy || !lease.current || args.ref !== lease.current
        || !Number.isFinite(args.x) || !Number.isFinite(args.y)) {
        return { status: 'failed', error: 'current_crop_reference_required' }
      }
      lease.current = null
      input.pan({ x: Number(args.x), y: Number(args.y) })
      return { status: 'dispatched' }
    },
  }] : [])])
}
