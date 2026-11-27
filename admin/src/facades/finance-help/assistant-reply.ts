import type { SiteAgentChatInput, SiteAgentPage } from '@nessie/schemas'
import { z } from 'zod'
import { isPrivateFinanceSiteAgentRoute } from '../../navigation/site-agent-route'
import { FINANCE_PAGE_GUIDE_NAME } from './model'
import { FINANCE_HELP_PAGES } from './pages'

const GuideTopic = z.enum(FINANCE_HELP_PAGES).refine(topic => topic !== 'unknown')
const GuideArguments = z.object({ page: GuideTopic.optional() }).strict()

type GuideCall = {
  name: 'page_tool_execute'
  arguments: { ref: string; capabilityFingerprint: string; arguments: z.infer<typeof GuideArguments> }
}

/** The same-origin Finance pilot can read only its observed written-help capability. */
export const financeGuideCall = (page: SiteAgentPage, hostOrigin: string | undefined, frameOrigin: string,
  requested?: { name: string; arguments: Record<string, unknown> }): GuideCall | undefined => {
  if (hostOrigin !== frameOrigin || !isPrivateFinanceSiteAgentRoute(page.routeTemplate)
    || !page.tools.some(tool => tool.name === 'page_tool_execute')) return
  const capability = page.capabilities.find(tool => tool.name === FINANCE_PAGE_GUIDE_NAME && tool.scope
    && tool.annotations?.readOnlyHint && !tool.annotations.consequentialHint)
  if (!capability) return
  if (requested && (requested.name !== 'page_tool_execute' || requested.arguments.ref !== capability.ref
    || requested.arguments.capabilityFingerprint !== page.capabilityFingerprint)) return
  const input = GuideArguments.safeParse(requested ? requested.arguments.arguments : {})
  if (!input.success) return
  return { name: 'page_tool_execute', arguments: { ref: capability.ref, capabilityFingerprint: page.capabilityFingerprint,
    arguments: input.data } }
}

const WrittenGuide = z.object({
  status: z.literal('observed'),
  pageOnScreen: GuideTopic,
  help: z.object({
    pageId: GuideTopic, title: z.string().min(1).max(180), summary: z.string().min(1).max(460),
    sections: z.array(z.object({
      title: z.string().min(1).max(180), items: z.array(z.string().min(1).max(700)).max(24),
    })).min(1).max(8),
  }),
})
export type FinanceAssistantGuide = z.infer<typeof WrittenGuide>

export const readFinanceAssistantGuide = (call: GuideCall, result: Pick<NonNullable<SiteAgentChatInput['result']>, 'status' | 'value'>) => {
  if (result.status !== 'dispatched') return
  const parsed = WrittenGuide.safeParse(result.value)
  if (!parsed.success || parsed.data.help.pageId !== (call.arguments.arguments.page ?? parsed.data.pageOnScreen)) return
  return parsed.data
}

/** Show only written instructions from guides that were actually read. */
export const financeAssistantGuideText = (...guides: FinanceAssistantGuide[]): string => {
  const blocks: string[] = []
  const included = new Set<string>()
  for (const { help } of guides) {
    if (included.has(help.pageId)) continue
    included.add(help.pageId)
    blocks.push(`**${help.title}**\n\n${help.summary}`)
    for (const section of help.sections) {
      blocks.push(`**${section.title}**\n\n` + section.items.map(item => '- ' + item).join('\n'))
    }
  }
  let output = ''
  for (const block of blocks) {
    if (output.length + block.length + 2 > 4_000) break
    output += output ? '\n\n' + block : block
  }
  return output
}
