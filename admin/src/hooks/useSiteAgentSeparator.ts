import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { siteAgentElementInView } from '../lib/site-agent-element-refs'
import { useSiteAgentCapabilities } from './useSiteAgentCapabilities'

/** Explicit size owners share this bridge; synthetic key events cannot perform browser defaults. */
export const useSiteAgentSeparator = (root: RefObject<HTMLDivElement | null>, input: {
  value: number; min: number; max: number; unit: 'pixels' | 'percent'; enabled?: boolean
  resize: (value: number) => void
}) => {
  const lease = useRef<string | null>(null)
  const location = useLocation()
  const enabled = input.enabled !== false && [input.value, input.min, input.max].every(Number.isFinite)
    && input.min <= input.max
  useLayoutEffect(() => { lease.current = null }, [input.value, input.min, input.max,
    input.unit, enabled, location.key])
  const available = () => enabled && root.current && siteAgentElementInView(root.current, root.current)
    && root.current.getAttribute('aria-disabled') !== 'true'
  const annotations = (readOnlyHint: boolean) => ({ readOnlyHint,
    consequentialHint: !readOnlyHint, untrustedContentHint: true })
  useSiteAgentCapabilities(root, enabled ? [{
    name: 'separator_inspect', description: 'Inspect this visible separator’s current size, unit and allowed range. '
      + 'The temporary reference expires after a size/range change or navigation.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: annotations(true),
    execute: () => {
      if (!available()) return { status: 'failed', error: 'current_separator_required' }
      lease.current = crypto.randomUUID()
      return { status: 'observed', ref: lease.current, value: input.value,
        min: input.min, max: input.max, unit: input.unit }
    },
  }, {
    name: 'separator_resize', description: 'Set the inspected separator’s size in its advertised unit. '
      + 'The same owner as keyboard resizing clamps and commits the preference.',
    inputSchema: { type: 'object', properties: { ref: { type: 'string', minLength: 1, maxLength: 80 },
      value: { type: 'number', minimum: -1000000, maximum: 1000000 } },
    required: ['ref', 'value'], additionalProperties: false }, annotations: annotations(false),
    execute: (args) => {
      if (!available() || !lease.current || args.ref !== lease.current || !Number.isFinite(args.value)) {
        return { status: 'failed', error: 'current_separator_reference_required' }
      }
      lease.current = null
      input.resize(Math.min(input.max, Math.max(input.min, Number(args.value))))
      return { status: 'dispatched' }
    },
  }] : [])
}
