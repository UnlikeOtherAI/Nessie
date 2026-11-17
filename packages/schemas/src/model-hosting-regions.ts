import { z } from 'zod'

/**
 * Where a model is hosted — the region the computers answering it stand in —
 * grouped the three ways an organisation's rule is written: Europe, the
 * United States, China. An organisation that may not send work to Chinese
 * hosts turns that region off on Admin › AI models, and every model hosted
 * there is switched off for it, the ones Ledger adds tomorrow included.
 *
 * The region is a property of Ledger's **service** (the host), never of the
 * model's maker: a Qwen served through OpenRouter stands where OpenRouter's
 * computers stand. Ledger does not publish a region yet, so the map below is
 * Nessie's reading of each service id; a service it does not know has no
 * region and is never switched off by this rule, which is said on the page.
 */

export const MODEL_HOSTING_REGIONS = ['eu', 'us', 'cn'] as const
export const ModelHostingRegionSchema = z.enum(MODEL_HOSTING_REGIONS)
export type ModelHostingRegion = z.infer<typeof ModelHostingRegionSchema>

/** The one scoped-setting key (organisation → team; a team narrows, never widens). */
export const MODEL_HOSTING_REGIONS_SETTING_KEY = 'inference.hostingRegions'

/** The regions a scope allows. Absent means all three; an empty list switches every known host off. */
export const ModelHostingRegionsSettingValueSchema = z.array(ModelHostingRegionSchema).max(3)
  .refine((regions) => new Set(regions).size === regions.length, { message: 'Each region at most once.' })

const ALL_REGIONS: ReadonlySet<ModelHostingRegion> = new Set(MODEL_HOSTING_REGIONS)

/**
 * Ledger service ids by the region their hosts stand in. Matching is on the
 * id's segments (`ledger-openai` → `openai`), lower-cased, so a deployment's
 * suffixed services still find their host; a region-locked service
 * (`REGION_LOCKED_SERVICES`) answers its promised region before this map.
 */
const HOSTS: Record<ModelHostingRegion, readonly string[]> = {
  cn: [
    'alibaba', 'baichuan', 'baidu', 'bytedance', 'dashscope', 'deepseek', 'doubao', 'ernie', 'glm', 'hunyuan',
    'iflytek', 'kimi', 'minimax', 'moonshot', 'qwen', 'sensetime', 'spark', 'stepfun', 'tencent', 'volcengine',
    'yi', 'zhipu',
  ],
  eu: ['aleph', 'alephalpha', 'ionos', 'mistral', 'nebius', 'ovh', 'ovhcloud', 'scaleway', 'stackit', 't-systems'],
  us: [
    'ai21', 'amazon', 'anthropic', 'anyscale', 'baseten', 'bedrock', 'cerebras', 'cohere', 'deepinfra', 'fireworks',
    'gemini', 'google', 'grok', 'groq', 'huggingface', 'lambda', 'meta', 'nvidia', 'openai', 'openrouter',
    'perplexity', 'replicate', 'sambanova', 'together', 'vertex', 'xai',
  ],
}

const REGION_BY_HOST: ReadonlyMap<string, ModelHostingRegion> = new Map(
  (Object.entries(HOSTS) as Array<[ModelHostingRegion, readonly string[]]>)
    .flatMap(([region, hosts]) => hosts.map((host) => [host, region] as const)),
)

/**
 * The region a Ledger service's hosts stand in, or null when Nessie does not
 * know the service. A region-locked service answers its promised region
 * (`bedrock-eu` is in Europe, whatever Amazon's home is); otherwise the whole
 * id is tried first, then its segments in order (`ledger-openai` → `openai`),
 * so a deployment's prefixed or suffixed service ids still find their host.
 */
export const hostingRegionOf = (serviceId: string | null | undefined): ModelHostingRegion | null => {
  const id = serviceId?.trim().toLowerCase()
  if (!id) return null
  const locked = regionLockOf(id)
  if (locked) return locked
  const whole = REGION_BY_HOST.get(id)
  if (whole) return whole
  for (const segment of id.split(/[-_/:.]/)) {
    const region = REGION_BY_HOST.get(segment)
    if (region) return region
  }
  return null
}

/** A stored setting value as the set of allowed regions; anything that is not a valid list means all three. */
export const allowedHostingRegions = (value: unknown): ReadonlySet<ModelHostingRegion> => {
  const parsed = ModelHostingRegionsSettingValueSchema.safeParse(value)
  return parsed.success ? new Set(parsed.data) : ALL_REGIONS
}

/** A team narrows the organisation's regions, never widens them. */
export const intersectHostingRegions = (
  organisation: ReadonlySet<ModelHostingRegion>,
  team: ReadonlySet<ModelHostingRegion>,
): ReadonlySet<ModelHostingRegion> => new Set([...organisation].filter((region) => team.has(region)))

/** Whether a service may be used under a scope's regions: an unknown host is never switched off by the rule. */
export const isHostingRegionAllowed = (
  allowed: ReadonlySet<ModelHostingRegion>,
  serviceId: string | null | undefined,
): boolean => {
  const region = hostingRegionOf(serviceId)
  return region === null || allowed.has(region)
}

/**
 * The Ledger services whose provider promises to process every request in one
 * region: OpenAI's data-residency endpoints, Claude with
 * `inference_geo: "us"`, and Claude on Amazon Bedrock's EU inference
 * profiles. Each costs the provider's 10% regional surcharge. A vendor's
 * ordinary service (`openai`, `anthropic`) makes no location promise, so it is
 * admitted only under Anywhere, whatever country its company is in.
 *
 * Explicit and exact: a service id not listed here is never treated as
 * region-locked.
 */
export const REGION_LOCKED_SERVICES: Readonly<Record<string, 'us' | 'eu'>> = {
  'openai-us': 'us',
  'openai-eu': 'eu',
  'anthropic-us': 'us',
  'bedrock-eu': 'eu',
}

/** The region a Ledger service promises to process requests in, or null when it promises none. */
export const regionLockOf = (serviceId: string | null | undefined): 'us' | 'eu' | null =>
  REGION_LOCKED_SERVICES[serviceId?.trim().toLowerCase() ?? ''] ?? null

