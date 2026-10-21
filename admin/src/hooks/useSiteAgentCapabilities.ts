import { registerSiteAgentCapabilities, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Component callbacks stay live without advertising a new definition version on every render. */
export const useSiteAgentCapabilities = (
  root: RefObject<HTMLElement | null>, definitions: readonly SiteAgentCapabilityDefinition[],
): void => {
  const latest = useRef(definitions)
  const registered = useRef<{ root: HTMLElement; signature: string; dispose: () => void } | null>(null)
  useLayoutEffect(() => {
    latest.current = definitions
    const element = root.current
    const signature = JSON.stringify(definitions.map(({ name, description, inputSchema, annotations }) => ({
      name, description, inputSchema, annotations,
    })))
    if (registered.current?.root === element && registered.current.signature === signature) return
    registered.current?.dispose()
    registered.current = element ? { root: element, signature,
      dispose: registerSiteAgentCapabilities(element, definitions.map((definition) => ({ ...definition,
        execute: (input, options) => {
          const current = latest.current.find((candidate) => candidate.name === definition.name)
          if (!current) throw new Error('site_agent_capability_unavailable')
          return current.execute(input, options)
        },
      }))),
    } : null
  })
  useLayoutEffect(() => () => { registered.current?.dispose(); registered.current = null }, [])
}
