import { readHostResourceReference, type SiteAgentHostResourceReference } from '@nessie/site-agent-browser'

/** Only explicit references from a successful host-tool result become cards; model prose is never parsed. */
export const siteAgentHostCards = (value: unknown): SiteAgentHostResourceReference[] => {
  let payload=value
  if(typeof value==='string') {
    if(value.length>32_000) return []
    try { payload=JSON.parse(value) } catch { return [] }
  }
  if(!payload || typeof payload!=='object' || Array.isArray(payload)) return []
  const record=payload as Record<string,unknown>
  if(record.isError===true || !Array.isArray(record.hostResourceCards) || record.hostResourceCards.length>4) return []
  const cards=record.hostResourceCards.map(readHostResourceReference)
  return cards.every((card):card is SiteAgentHostResourceReference=>card!==null)?cards:[]
}
