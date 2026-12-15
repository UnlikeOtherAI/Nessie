import { isRecord } from './contract.js'

export type SiteAgentHostResourceReference = {
  type: 'host_resource'; schemaVersion: 1; resource: { type: string; id: string }
}
export type SiteAgentHostResourceBlock =
  | { type: 'text'; markdown: string }
  | { type: 'fields'; items: { label: string; value: string }[] }
  | { type: 'chips'; label?: string; items: string[] }
export type SiteAgentHostResourcePresenter = {
  revision: string; blocks: SiteAgentHostResourceBlock[]
  action?: { type: 'open_resource'; label: string }
}
export type SiteAgentHostResourceResult =
  | { status: 'available'; presenter: SiteAgentHostResourcePresenter }
  | { status: 'opened' | 'unavailable' }
export type ResourceControl =
  | { type: 'resource-cancel'; requestId: string }
  | { type: 'resource-request'; requestId: string; action: 'resolve' | 'open'; reference: SiteAgentHostResourceReference }
  | { type: 'resource-result'; requestId: string; result: SiteAgentHostResourceResult }

const keys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key))
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
export const readHostResourceReference = (value: unknown): SiteAgentHostResourceReference | null => {
  if (!isRecord(value) || !keys(value,['type','schemaVersion','resource']) || value.type !== 'host_resource'
    || value.schemaVersion !== 1 || !isRecord(value.resource) || !keys(value.resource,['type','id'])
    || !text(value.resource.type,64) || !/^[a-z][a-z0-9_.-]*$/.test(value.resource.type)
    || !text(value.resource.id,128) || !/^[A-Za-z0-9_.:-]+$/.test(value.resource.id)) return null
  return value as SiteAgentHostResourceReference
}
const readBlock = (block: unknown): boolean => {
  if (!isRecord(block)) return false
  if (block.type === 'text') return keys(block,['type','markdown']) && text(block.markdown,2000)
  if (block.type === 'fields') return keys(block,['type','items']) && Array.isArray(block.items)
    && block.items.length > 0 && block.items.length <= 12 && block.items.every((item: unknown) =>
      isRecord(item) && keys(item,['label','value']) && text(item.label,60) && text(item.value,300))
  return block.type === 'chips' && keys(block,['type','label','items'])
    && (block.label === undefined || text(block.label,60)) && Array.isArray(block.items)
    && block.items.length > 0 && block.items.length <= 40 && block.items.every((item: unknown) => text(item,60))
}
export const readHostResourcePresenter = (value: unknown): SiteAgentHostResourcePresenter | null =>
  isRecord(value) && keys(value,['revision','blocks','action']) && text(value.revision,128)
    && Array.isArray(value.blocks) && value.blocks.length > 0
    && value.blocks.length <= 12 && value.blocks.every(readBlock)
    && (value.action === undefined || (isRecord(value.action) && keys(value.action,['type','label'])
      && value.action.type === 'open_resource' && text(value.action.label,80)))
    ? value as SiteAgentHostResourcePresenter : null
export const readHostResourceResult = (value: unknown): SiteAgentHostResourceResult | null => {
  if (!isRecord(value)) return null
  if (value.status === 'available') return keys(value,['status','presenter']) && readHostResourcePresenter(value.presenter)
    ? value as SiteAgentHostResourceResult : null
  return keys(value,['status']) && (value.status === 'opened' || value.status === 'unavailable')
    ? value as SiteAgentHostResourceResult : null
}
export const readResourceControl = (value: Record<string, unknown>, header: readonly string[]):
  ResourceControl | null => {
  if (typeof value.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.requestId)) return null
  if (value.type === 'resource-cancel') return keys(value,[...header,'requestId']) ? value as ResourceControl : null
  if (value.type === 'resource-request') return keys(value,[...header,'requestId','action','reference'])
    && (value.action === 'resolve' || value.action === 'open') && readHostResourceReference(value.reference)
    ? value as ResourceControl : null
  return value.type === 'resource-result' && keys(value,[...header,'requestId','result']) && readHostResourceResult(value.result)
    ? value as ResourceControl : null
}
