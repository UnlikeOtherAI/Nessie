import { z } from 'zod'

export const CURRENT_FINANCE_TERMS_VERSION = '2026-12-20.v2' as const
export const CURRENT_FINANCE_TERMS_EFFECTIVE_DATE = '2026-12-20' as const

export const FinanceTermsLanguageSchema = z.enum(['en', 'cs'])
export type FinanceTermsLanguage = z.infer<typeof FinanceTermsLanguageSchema>

export const resolveFinanceTermsLanguage = (locale?: string | null): FinanceTermsLanguage =>
  typeof locale === 'string' && locale.trim().toLowerCase().startsWith('cs') ? 'cs' : 'en'

export const FinanceTermsSurfaceSchema = z.enum(['web_admin', 'cfo_agent', 'api'])
export type FinanceTermsSurface = z.infer<typeof FinanceTermsSurfaceSchema>

export const FinanceTermsAcknowledgementsInputSchema = z.object({
  notFinancialService: z.literal(true),
  userResponsibleForVerificationAndFiling: z.literal(true),
  aiMakesMistakesHumanReviewRequired: z.literal(true),
  liabilityLimitsAccepted: z.literal(true),
}).strict()
export type FinanceTermsAcknowledgementsInput = z.infer<typeof FinanceTermsAcknowledgementsInputSchema>

export const FinanceTermsAcknowledgementsRecordSchema = z.object({
  notFinancialService: z.boolean(),
  userResponsibleForVerificationAndFiling: z.boolean(),
  aiMakesMistakesHumanReviewRequired: z.boolean(),
  liabilityLimitsAccepted: z.boolean().optional(),
  liabilityLimitsAndAuditLogConsent: z.boolean().optional(),
}).strict()
export type FinanceTermsAcknowledgementsRecord = z.infer<typeof FinanceTermsAcknowledgementsRecordSchema>

/**
 * Minimal non-fingerprinting contract-formation metadata.
 * Terminal-equipment fingerprinting attributes (CPU cores, screen size, colour
 * depth, pixel ratio, touch points, cookie state) are intentionally NOT collected
 * (UK PECR reg. 6 / Sch. A1, Czech Act No. 127/2005 Sb. § 89(3), GDPR Art. 5(1)(c)).
 */
export const FinanceTermsClientMetadataSchema = z.object({
  scrolledToEnd: z.boolean().optional(),
  termsLanguage: FinanceTermsLanguageSchema.optional(),
  actorRole: z.string().trim().max(32).optional(),
}).strict()
export type FinanceTermsClientMetadata = z.infer<typeof FinanceTermsClientMetadataSchema>

export const AcceptFinanceTermsRequestSchema = z.object({
  termsVersion: z.string().trim().min(1).max(64),
  termsLanguage: FinanceTermsLanguageSchema.default('en'),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  uiLocale: z.string().trim().min(2).max(32),
  clientTimezone: z.string().trim().min(1).max(64),
  surface: FinanceTermsSurfaceSchema.default('web_admin'),
  pageUrl: z.string().trim().max(512).nullable().optional(),
  scrolledToEnd: z.boolean().default(true),
  clientMetadata: FinanceTermsClientMetadataSchema.default({}),
  acknowledgements: FinanceTermsAcknowledgementsInputSchema,
}).strict()
export type AcceptFinanceTermsRequest = z.infer<typeof AcceptFinanceTermsRequestSchema>

export const FinanceTermsClauseSchema = z.object({
  id: z.string().min(1),
  heading: z.string().min(1),
  body: z.string().min(1),
  jurisdiction: z.enum(['general', 'uk', 'cz', 'audit']),
}).strict()
export type FinanceTermsClause = z.infer<typeof FinanceTermsClauseSchema>

export const FinanceTermsDocumentSchema = z.object({
  version: z.string().min(1).max(64),
  language: FinanceTermsLanguageSchema,
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  topSummary: z.string().min(1),
  clauses: z.array(FinanceTermsClauseSchema).min(1),
}).strict()
export type FinanceTermsDocument = z.infer<typeof FinanceTermsDocumentSchema>

export const FinanceTermsStatusSchema = z.object({
  accepted: z.boolean(),
  currentVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptedVersion: z.string().min(1).max(64).nullable(),
  acceptedAt: z.string().datetime().nullable(),
  acceptanceId: z.string().uuid().nullable(),
  acceptanceDigestSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  document: FinanceTermsDocumentSchema,
}).strict()
export type FinanceTermsStatus = z.infer<typeof FinanceTermsStatusSchema>

export const FinanceTermsAcceptanceRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid().nullable(),
  userId: z.string().uuid(),
  userEmail: z.string().min(1).max(320),
  userDisplayName: z.string().max(256).nullable(),
  uoaSub: z.string().max(256).nullable(),
  termsVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptedAt: z.string().datetime(),
  ipAddress: z.string().min(1).max(64),
  forwardedFor: z.string().max(256).nullable(),
  userAgent: z.string().max(512),
  acceptLanguage: z.string().max(256).nullable(),
  uiLocale: z.string().min(1).max(32),
  clientTimezone: z.string().min(1).max(64),
  surface: FinanceTermsSurfaceSchema,
  pageUrl: z.string().max(512).nullable(),
  browserSignatureHash: z.string().regex(/^[0-9a-f]{64}$/),
  clientMetadata: FinanceTermsClientMetadataSchema,
  acknowledgements: FinanceTermsAcknowledgementsRecordSchema,
  acceptanceDigestSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()
export type FinanceTermsAcceptanceRecord = z.infer<typeof FinanceTermsAcceptanceRecordSchema>

export const AcceptFinanceTermsResponseSchema = z.object({
  accepted: z.literal(true),
  currentVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptedVersion: z.string().min(1).max(64),
  acceptedAt: z.string().datetime(),
  acceptanceId: z.string().uuid(),
  acceptanceDigestSha256: z.string().regex(/^[0-9a-f]{64}$/),
  receipt: FinanceTermsAcceptanceRecordSchema,
}).strict()
export type AcceptFinanceTermsResponse = z.infer<typeof AcceptFinanceTermsResponseSchema>

export const FinanceTermsAcceptanceListResponseSchema = z.object({
  currentVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptances: z.array(FinanceTermsAcceptanceRecordSchema),
}).strict()
export type FinanceTermsAcceptanceListResponse = z.infer<typeof FinanceTermsAcceptanceListResponseSchema>

export const FINANCE_TERMS_TOP_SUMMARY_EN =
  'Finance and the CFO agent are AI software tools — not an accountant, tax adviser, auditor, or '
  + 'regulated financial adviser. AI systems, tax rules, and imported figures make mistakes, so a '
  + 'competent human must check every number and draft before you rely on it or file anything with '
  + 'a government authority. Our liability to business customers is limited (Clause 1); mandatory '
  + 'consumer and Czech weaker-party rights are unaffected. Read the full terms below before accepting.'

export const FINANCE_TERMS_TOP_SUMMARY_CS =
  'Sekce Finance a CFO agent jsou softwarové nástroje s umělou inteligencí — nikoli účetní, daňový '
  + 'poradce, auditor ani regulovaný finanční poradce. AI systémy, daňové výpočty i importované údaje '
  + 'mohou obsahovat chyby, proto musí každé číslo a návrh před použitím nebo podáním úřadu zkontrolovat '
  + 'odborně způsobilá osoba. Naše odpovědnost vůči podnikatelům je omezena (článek 1); práva spotřebitelů '
  + 'a slabší strany tím nejsou dotčena. Před přijetím si přečtěte úplné podmínky níže.'

/**
 * Authoritative English legal clauses for version 2026-12-20.v2.
 * Clause 1 places liability limits and statutory carve-outs first for prominence.
 */
export const FINANCE_TERMS_CLAUSES_EN: readonly FinanceTermsClause[] = [
  {
    id: 'liability_limits_and_carveouts',
    jurisdiction: 'general',
    heading: '1. Limitation of liability and mandatory statutory carve-outs',
    body:
      'Nothing in these terms limits or excludes liability for fraud, fraudulent misrepresentation, '
      + 'death or personal injury caused by negligence, harm caused intentionally or by gross negligence, '
      + 'harm to a person’s natural rights, or any other liability that cannot lawfully be limited or excluded. '
      + 'Consumers and weaker parties: If you are a consumer (UK Consumer Rights Act 2015; Czech Civil Code '
      + 'Act No. 89/2012 Sb. § 419) or a weaker party (slabší strana, Czech Civil Code §§ 433 and 2898), '
      + 'this clause does not exclude or limit your statutory rights or your right to compensation; '
      + 'mandatory protections under UK Consumer Rights Act 2015 (ss.47, 49, 57, 62, 65, 68) and Czech '
      + 'Civil Code (§§ 1814(1)(a), 1815, 2898) prevail. '
      + 'Business customers: If you deal wholly in the course of business and are not a weaker party, '
      + 'UnlikeOtherAI s.r.o.’s aggregate liability arising out of Finance or the CFO agent in any 12-month '
      + 'period is limited to the fees paid to us for Nessie in the 12 months preceding the claim (subject to '
      + 'statutory reasonableness requirements under the UK Unfair Contract Terms Act 1977 ss.2, 3, 11 and '
      + 'Part II ss.16, 17, 24 for Scotland, and Misrepresentation Act 1967 s.3). This limit applies only '
      + 'between you and UnlikeOtherAI s.r.o. and does not affect any statutory duties owed to tax or public '
      + 'authorities. If any part of this clause is held unenforceable, the remaining parts stay in force '
      + '(Czech Civil Code § 576).',
  },
  {
    id: 'ai_system_and_human_review',
    jurisdiction: 'general',
    heading: '2. AI disclosure, calculation errors, and mandatory competent-human review',
    body:
      'You are interacting with an AI system (Regulation (EU) 2024/1689, Art. 50(1)). AI systems, '
      + 'built-in tax calculations, statutory rates, compliance deadlines, and document extraction can and '
      + 'do make mistakes — including miscalculations, misclassifications, stale rates, or omitted rules. '
      + 'Every output, calculation, ledger entry, export, and draft MUST be reviewed and verified by a '
      + 'competent human before relying on it or submitting anything to any authority. You must not use '
      + 'Finance or the CFO agent to make automated creditworthiness assessments of natural persons.',
  },
  {
    id: 'software_tool_only',
    jurisdiction: 'general',
    heading: '3. Software tool only — not a regulated financial, tax, accounting, or audit service',
    body:
      'Nessie (operated by UnlikeOtherAI s.r.o.) is a software and AI workflow tool only across the United '
      + 'Kingdom, the Czech Republic, and all other supported jurisdictions. UnlikeOtherAI s.r.o. is not a '
      + 'financial services firm, financial or investment adviser, accounting firm, audit firm, or tax adviser. '
      + 'Nothing produced by Finance or the CFO agent constitutes regulated financial, investment, legal, '
      + 'accounting, or tax advice, or an audit opinion.',
  },
  {
    id: 'uk_regulatory_status',
    jurisdiction: 'uk',
    heading: '4. United Kingdom regulatory scope (FSMA 2000, MLR 2017, Finance Act 2026)',
    body:
      'UnlikeOtherAI s.r.o. is not an authorised person under Part 4A of the Financial Services and Markets '
      + 'Act 2000 (FSMA 2000) and does not hold itself out as carrying on a regulated activity under s.22. '
      + 'You must not treat any output as a personal investment recommendation or as a financial promotion '
      + 'under FSMA 2000 s.21, nor forward it as one. We do not act as your HMRC agent, do not file under '
      + 'an HMRC agent services account, and do not hold ourselves out as an external accountant or tax '
      + 'adviser under the Money Laundering Regulations 2017 regs. 8(2)(c) and 11(c)–(d); Nessie is supplied '
      + 'strictly as software for your own use (Finance Act 2026 Part 7 and Schedule 20 para 1(1)(a)). '
      + 'You or your qualified adviser remain responsible for reviewing and submitting filings to HMRC and '
      + 'Companies House from your own accounts.',
  },
  {
    id: 'cz_regulatory_status',
    jurisdiction: 'cz',
    heading: '5. Czech Republic regulatory scope (Acts 523/1992, 93/2009, 455/1991, 563/1991, 280/2009)',
    body:
      'UnlikeOtherAI s.r.o. does not provide tax advisory services (daňové poradenství) and is neither a '
      + 'registered tax adviser (daňový poradce) nor a tax advisory company (daňově poradenská společnost) '
      + 'under Act No. 523/1992 Sb. (KDP ČR), neither an auditor nor an audit firm (auditorská společnost) '
      + 'under Act No. 93/2009 Sb. (KAČR), and does not perform the bound bookkeeping trade under Annex 2 '
      + 'to the Trade Licensing Act (Act No. 455/1991 Sb.). We do not provide investment services under '
      + 'Act No. 256/2004 Sb. § 4 or payment services under Act No. 370/2017 Sb. § 3, and we do not hold '
      + 'client funds. Under Act No. 563/1991 Sb. § 5(2), your accounting unit (účetní jednotka) remains '
      + 'responsible for its books and its directors or legal representatives (statutární orgán) for signing '
      + 'financial statements. Under Act No. 280/2009 Sb. (daňový řád), the taxpayer (daňový subjekt) '
      + 'remains responsible for filings and payments to Finanční správa ČR, ČSSZ, and health insurers; '
      + 'accepting these terms does not appoint UnlikeOtherAI s.r.o. as your representative (zástupce).',
  },
  {
    id: 'third_party_data_and_privilege',
    jurisdiction: 'general',
    heading: '6. Third-party data, changing laws, and no professional privilege',
    body:
      'Data retrieved from ARES, the Czech Commercial Register (obchodní rejstřík), Companies House, HMRC, '
      + 'Finanční správa ČR, Xero, or connected bank feeds comes from third parties (bank connections are '
      + 'provided by authorised third-party providers); it may be delayed, incomplete, or inaccurate and must '
      + 'be verified against primary official sources. Tax rules, rates, and filing deadlines change; outputs '
      + 'reflect only the rules configured as of the date shown. Communications with Nessie are NOT covered '
      + 'by legal advice privilege, litigation privilege, or the statutory confidentiality (mlčenlivost) of a '
      + 'daňový poradce, auditor, or advokát; do not enter privileged material unless you choose to share it.',
  },
  {
    id: 'governing_law_and_authority',
    jurisdiction: 'general',
    heading: '7. Precedence, governing law, language, and opt-out',
    body:
      'These terms supplement the Nessie Terms and prevail over them for Finance and the CFO agent. For '
      + 'business customers, Czech law governs and Czech courts have jurisdiction; mandatory statutory and '
      + 'consumer protections of your country of habitual residence remain unaffected (Rome I Art. 6). The '
      + 'Czech text prevails for customers established or habitually resident in the Czech Republic; the '
      + 'English text prevails otherwise. Accepting on behalf of a business confirms your acknowledgement '
      + 'within your role without shifting statutory entity duties onto an employee personally. If you do '
      + 'not agree with these terms, decline and do not use Finance or the CFO agent.',
  },
  {
    id: 'acceptance_record_and_privacy',
    jurisdiction: 'audit',
    heading: '8. Acceptance record and privacy notice (GDPR / UK GDPR Arts. 5, 6, 13, 17, 21)',
    body:
      'Controller: UnlikeOtherAI s.r.o. (contact and full company details are published at /privacy). '
      + 'Lawful basis: We record your acceptance in our legitimate interest in proving what terms were agreed '
      + 'and establishing, exercising, or defending legal claims (Art. 6(1)(f) GDPR / UK GDPR), and — where '
      + 'you contract personally — for contract performance (Art. 6(1)(b)). We do not rely on Art. 6(1)(c) '
      + 'or on bundled consent. '
      + 'Minimal data stored: User ID, email, display name, UOA subject, organisation and team IDs, your role '
      + 'at acceptance, server UTC timestamp, terms version, language and SHA-256, UI locale, timezone, page '
      + 'path (without query parameters), your explicit acknowledgements, and a tamper-evident cryptographic '
      + 'digest; plus standard server HTTP security headers (IP address, User-Agent, Accept-Language) kept '
      + 'for 12 months. We do not collect device fingerprints (no CPU cores, screen size, colour depth, pixel '
      + 'ratio, touch points, or cookie checks). Organisation owners and admins can see that you accepted, '
      + 'when, and which version, without seeing your IP address or User-Agent. '
      + 'Retention and rights: The minimised acceptance record is kept while your organisation uses Finance '
      + 'and for 6 years afterwards (Limitation Act 1980 s.5), extended only while a specific legal claim is '
      + 'pending up to statutory long-stop limits. Records are write-protected against normal application '
      + 'modification; erasure under Art. 17(3)(e) is assessed case by case. You may request access, '
      + 'rectification, erasure, restriction, or portability, and you may object at any time (Art. 21). '
      + 'Complaints: ICO (ico.org.uk) or ÚOOÚ (uoou.gov.cz).',
  },
] as const

/**
 * Authoritative Czech legal clauses for version 2026-12-20.v2.
 * Prevails for Czech customers and consumers (Civil Code §§ 1753, 1799, 1800, 1811).
 */
export const FINANCE_TERMS_CLAUSES_CS: readonly FinanceTermsClause[] = [
  {
    id: 'liability_limits_and_carveouts',
    jurisdiction: 'general',
    heading: '1. Omezení odpovědnosti a zákonné výjimky',
    body:
      'Nic v těchto podmínkách neomezuje ani nevylučuje odpovědnost za podvod, podvodné uvedení v omyl, '
      + 'smrt nebo újmu na zdraví způsobenou nedbalostí, újmu způsobenou úmyslně nebo z hrubé nedbalosti, '
      + 'újmu na přirozených právech člověka ani jinou odpovědnost, kterou zákon neumožňuje omezit či vyloučit. '
      + 'Spotřebitelé a slabší strana: Jste-li spotřebitel (§ 419 občanského zákoníku, zák. č. 89/2012 Sb.; '
      + 'britský Consumer Rights Act 2015) nebo slabší strana (§§ 433 a 2898 občanského zákoníku), tento článek '
      + 'neomezuje ani nevylučuje vaše zákonná práva ani právo na náhradu újmy; kogentní ustanovení občanského '
      + 'zákoníku (§§ 1814 písm. a), 1815, 2898) a britského Consumer Rights Act 2015 (ss.47, 49, 57, 62, 65, 68) '
      + 'mají vždy přednost. '
      + 'Podnikatelé: Jednáte-li plně v rámci podnikání a nejste slabší stranou, celková odpovědnost společnosti '
      + 'UnlikeOtherAI s.r.o. v souvislosti se sekcí Finance nebo CFO agentem za kterýchkoli 12 měsíců je '
      + 'omezena na výši poplatků uhrazených za Nessie za posledních 12 měsíců před uplatněním nároku (s výhradou '
      + 'požadavků přiměřenosti dle britského UCTA 1977 ss.2, 3, 11 a části II ss.16, 17, 24 pro Skotsko a '
      + 'Misrepresentation Act 1967 s.3). Toto omezení platí pouze mezi vámi a UnlikeOtherAI s.r.o. a nedotýká '
      + 'se zákonných povinností vůči správcům daně ani jiným úřadům. Je-li některá část tohoto ustanovení '
      + 'neúčinná, ostatní části zůstávají v platnosti (§ 576 občanského zákoníku).',
  },
  {
    id: 'ai_system_and_human_review',
    jurisdiction: 'general',
    heading: '2. Informace o systému AI, chyby ve výpočtech a povinná lidská kontrola',
    body:
      'Komunikujete se systémem umělé inteligence (nařízení (EU) 2024/1689, čl. 50 odst. 1). AI systémy, '
      + 'vestavěné daňové výpočty, sazby, termíny podání i vytěžování dokladů mohou obsahovat a obsahují '
      + 'chyby — včetně početních chyb, nesprávné klasifikace, zastaralých sazeb či opomenutých pravidel. '
      + 'Každý výstup, výpočet, účetní zápis, export i návrh MUSÍ před použitím nebo podáním jakémukoli úřadu '
      + 'zkontrolovat a ověřit odborně způsobilá lidská osoba. Sekci Finance ani CFO agenta nesmíte používat '
      + 'k automatizovanému hodnocení úvěruschopnosti fyzických osob.',
  },
  {
    id: 'software_tool_only',
    jurisdiction: 'general',
    heading: '3. Pouze softwarový nástroj — nikoli regulovaná finanční, daňová, účetní ani auditorská služba',
    body:
      'Nessie (provozovaný společností UnlikeOtherAI s.r.o.) je výhradně softwarový a AI nástroj pro podporu '
      + 'pracovních postupů v České republice, Spojeném království i všech dalších podporovaných zemích. '
      + 'UnlikeOtherAI s.r.o. není poskytovatelem finančních služeb, finančním ani investičním poradcem, '
      + 'účetní ani auditorskou společností ani daňovým poradcem. Žádný výstup ze sekce Finance ani od CFO '
      + 'agenta nepředstavuje regulované finanční, investiční, právní, účetní ani daňové poradenství ani '
      + 'výrok auditora.',
  },
  {
    id: 'uk_regulatory_status',
    jurisdiction: 'uk',
    heading: '4. Regulatorní vymezení pro Spojené království (FSMA 2000, MLR 2017, Finance Act 2026)',
    body:
      'UnlikeOtherAI s.r.o. není osobou oprávněnou podle části 4A britského zákona Financial Services and '
      + 'Markets Act 2000 (FSMA 2000) a neprovozuje regulovanou činnost dle s.22. Žádný výstup nesmíte chápat '
      + 'jako osobní investiční doporučení ani jako finanční propagaci dle FSMA 2000 s.21 ani jej takto šířit. '
      + 'Nepůsobíme jako váš HMRC agent, nepodáváme přiznání přes agent services account ani nevystupujeme jako '
      + 'external accountant či tax adviser dle MLR 2017 regs. 8(2)(c) a 11(c)–(d); Nessie je poskytován '
      + 'výhradně jako software pro vaše vlastní použití (Finance Act 2026 část 7 a příloha 20 odst. 1(1)(a)). '
      + 'Za kontrolu a podání vůči HMRC a Companies House z vlastních účtů odpovídáte vy či váš kvalifikovaný poradce.',
  },
  {
    id: 'cz_regulatory_status',
    jurisdiction: 'cz',
    heading: '5. Regulatorní vymezení pro Českou republiku (zák. č. 523/1992, 93/2009, 455/1991, 563/1991, 280/2009 Sb.)',
    body:
      'UnlikeOtherAI s.r.o. neposkytuje daňové poradenství a není daňovým poradcem ani daňově poradenskou '
      + 'společností podle zákona č. 523/1992 Sb. (KDP ČR), není auditorem ani auditorskou společností podle '
      + 'zákona č. 93/2009 Sb. (KAČR) a nevykonává vázanou živnost vedení účetnictví podle přílohy č. 2 zákona '
      + 'č. 455/1991 Sb. (živnostenský zákon). Neposkytujeme investiční služby podle § 4 zákona č. 256/2004 Sb. '
      + 'ani platební služby podle § 3 zákona č. 370/2017 Sb. a nedržíme peněžní prostředky klientů. Podle § 5 '
      + 'odst. 2 zákona č. 563/1991 Sb. zůstává za vedení účetnictví odpovědná účetní jednotka a za podpis '
      + 'účetní závěrky její statutární orgán. Podle zákona č. 280/2009 Sb. (daňový řád) zůstává za podání a '
      + 'platby vůči Finanční správě ČR, ČSSZ a zdravotním pojišťovnám odpovědný daňový subjekt; přijetím '
      + 'těchto podmínek se UnlikeOtherAI s.r.o. nestává vaším zástupcem.',
  },
  {
    id: 'third_party_data_and_privilege',
    jurisdiction: 'general',
    heading: '6. Údaje třetích stran, změny právních předpisů a neexistence profesní mlčenlivosti',
    body:
      'Údaje načtené z registrů ARES, obchodního rejstříku, Companies House, HMRC, Finanční správy ČR, Xero '
      + 'nebo připojených bankovních účtů pocházejí od třetích stran (bankovní napojení zajišťují oprávnění '
      + 'poskytovatelé třetích stran); mohou být opožděné, neúplné nebo nepřesné a je nutné je ověřit z '
      + 'primárních oficiálních zdrojů. Daňové předpisy, sazby a lhůty se mění; výstupy vycházejí pouze z '
      + 'pravidel platných k datu uvedenému na výstupu. Komunikace v Nessie NEPODLÉHÁ zákonné povinnosti '
      + 'mlčenlivosti daňového poradce, auditora ani advokáta ani právnímu privilegiu (legal professional '
      + 'privilege); nevkládejte důvěrné právní rady, pokud je nechcete sdílet s UnlikeOtherAI s.r.o.',
  },
  {
    id: 'governing_law_and_authority',
    jurisdiction: 'general',
    heading: '7. Přednost, rozhodné právo, jazyková verze a právo nesouhlasit',
    body:
      'Tyto podmínky doplňují obecné podmínky Nessie a v otázkách sekce Finance a CFO agenta mají před nimi '
      + 'přednost. Pro podnikatele se řídí českým právem a příslušné jsou soudy České republiky; kogentní '
      + 'ochrana spotřebitele a zákonná práva země obvyklého bydliště zůstávají zachována (Řím I, čl. 6). '
      + 'Pro zákazníky usazené nebo mající obvyklé bydliště v České republice má přednost česká verze; v '
      + 'ostatních případech anglická verze. Přijetím v rámci organizace potvrzujete seznámení v rozsahu své '
      + 'role, aniž by tím na zaměstnance osobně přecházely zákonné povinnosti společnosti. Pokud s podmínkami '
      + 'nesouhlasíte, odmítněte je a nepoužívejte sekci Finance ani CFO agenta.',
  },
  {
    id: 'acceptance_record_and_privacy',
    jurisdiction: 'audit',
    heading: '8. Záznam o přijetí podmínek a informace o zpracování osobních údajů (GDPR / UK GDPR čl. 5, 6, 13, 17, 21)',
    body:
      'Správce: UnlikeOtherAI s.r.o. (kontaktní a identifikační údaje jsou zveřejněny na /privacy). '
      + 'Právní základ: Přijetí podmínek zaznamenáváme na základě oprávněného zájmu na prokázání sjednaných '
      + 'podmínek a pro určení, výkon nebo obhajobu právních nároků (čl. 6 odst. 1 písm. f) GDPR / UK GDPR) '
      + 'a u osob uzavírajících smlouvu osobně také pro plnění smlouvy (čl. 6 odst. 1 písm. b)). Nespoléháme '
      + 'na čl. 6 odst. 1 písm. c) ani na vynucený souhlas. '
      + 'Rozsah údajů: ID uživatele, e-mail, zobrazované jméno, UOA identifikátor, ID organizace a týmu, vaše '
      + 'role při přijetí, serverové UTC časové razítko, verze, jazyk a SHA-256 podmínek, jazyk rozhraní, '
      + 'časové pásmo, cesta stránky (bez parametrů dotazu), vaše jednotlivá potvrzení a kryptografický otisk '
      + 'záznamu; dále standardní serverové bezpečnostní hlavičky HTTP (IP adresa, User-Agent, Accept-Language) '
      + 'uchovávané po dobu 12 měsíců. Nesbíráme otisky zařízení (žádná jádra CPU, rozlišení obrazovky, barevná '
      + 'hloubka, poměr pixelů, dotykové body ani kontrola cookies). Vlastníci a správci organizace vidí pouze, '
      + 'že jste podmínky přijali, kdy a jakou verzi — nikoli vaši IP adresu ani hlavičku User-Agent. '
      + 'Doba uchování a práva: Minimalizovaný záznam o přijetí uchováváme po dobu využívání sekce Finance '
      + 'organizací a 6 let poté (Limitation Act 1980 s.5), prodlouženou pouze po dobu trvání konkrétního '
      + 'právního nároku do uplynutí zákonných prekluzivních lhůt. Záznamy jsou chráněny proti běžným úpravám; '
      + 'výjimka z výmazu dle čl. 17 odst. 3 písm. e) se posuzuje individuálně. Máte právo na přístup, opravu, '
      + 'výmaz, omezení zpracování, přenositelnost a právo kdykoli vznést námitku (čl. 21). Stížnost lze '
      + 'podat u ÚOOÚ (uoou.gov.cz) nebo ICO (ico.org.uk).',
  },
] as const

export const FINANCE_TERMS_CLAUSES = FINANCE_TERMS_CLAUSES_EN
export const CANONICAL_FINANCE_TERMS_CLAUSES = FINANCE_TERMS_CLAUSES_EN

export const FINANCE_TERMS_DOCUMENTS = {
  en: {
    version: CURRENT_FINANCE_TERMS_VERSION,
    language: 'en' as const,
    effectiveDate: CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
    topSummary: FINANCE_TERMS_TOP_SUMMARY_EN,
    clauses: FINANCE_TERMS_CLAUSES_EN,
  },
  cs: {
    version: CURRENT_FINANCE_TERMS_VERSION,
    language: 'cs' as const,
    effectiveDate: CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
    topSummary: FINANCE_TERMS_TOP_SUMMARY_CS,
    clauses: FINANCE_TERMS_CLAUSES_CS,
  },
} as const

export const FINANCE_TERMS_DOCUMENT = FINANCE_TERMS_DOCUMENTS.en

export const FINANCE_TERMS_CANONICAL_PAYLOADS: Record<FinanceTermsLanguage, string> = {
  en: JSON.stringify(FINANCE_TERMS_DOCUMENTS.en),
  cs: JSON.stringify(FINANCE_TERMS_DOCUMENTS.cs),
}

export const FINANCE_TERMS_CANONICAL_PAYLOAD = FINANCE_TERMS_CANONICAL_PAYLOADS.en
