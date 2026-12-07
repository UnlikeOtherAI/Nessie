import { z } from 'zod';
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
export declare const MODEL_HOSTING_REGIONS: readonly ["eu", "us", "cn"];
export declare const ModelHostingRegionSchema: z.ZodEnum<["eu", "us", "cn"]>;
export type ModelHostingRegion = z.infer<typeof ModelHostingRegionSchema>;
/** The one scoped-setting key (organisation → team; a team narrows, never widens). */
export declare const MODEL_HOSTING_REGIONS_SETTING_KEY = "inference.hostingRegions";
/** The regions a scope allows. Absent means all three; an empty list switches every known host off. */
export declare const ModelHostingRegionsSettingValueSchema: z.ZodEffects<z.ZodArray<z.ZodEnum<["eu", "us", "cn"]>, "many">, ("eu" | "us" | "cn")[], ("eu" | "us" | "cn")[]>;
/**
 * The region a Ledger service's hosts stand in, or null when Nessie does not
 * know the service. A region-locked service answers its promised region
 * (`bedrock-eu` is in Europe, whatever Amazon's home is); otherwise the whole
 * id is tried first, then its segments in order (`ledger-openai` → `openai`),
 * so a deployment's prefixed or suffixed service ids still find their host.
 */
export declare const hostingRegionOf: (serviceId: string | null | undefined) => ModelHostingRegion | null;
/** A stored setting value as the set of allowed regions; anything that is not a valid list means all three. */
export declare const allowedHostingRegions: (value: unknown) => ReadonlySet<ModelHostingRegion>;
/** A team narrows the organisation's regions, never widens them. */
export declare const intersectHostingRegions: (organisation: ReadonlySet<ModelHostingRegion>, team: ReadonlySet<ModelHostingRegion>) => ReadonlySet<ModelHostingRegion>;
/** Whether a service may be used under a scope's regions: an unknown host is never switched off by the rule. */
export declare const isHostingRegionAllowed: (allowed: ReadonlySet<ModelHostingRegion>, serviceId: string | null | undefined) => boolean;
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
export declare const REGION_LOCKED_SERVICES: Readonly<Record<string, 'us' | 'eu'>>;
/** The region a Ledger service promises to process requests in, or null when it promises none. */
export declare const regionLockOf: (serviceId: string | null | undefined) => "us" | "eu" | null;
