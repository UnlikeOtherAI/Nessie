import type { EuUkCountryCode } from '@nessie/schemas/finance-entities'
import type { CountryFinanceDeps, CountryFinanceHandler } from './types.js'

export type CountryFinanceHandlerFactory = (deps: CountryFinanceDeps) => CountryFinanceHandler

/**
 * Injectable registry for EU27 + UK country finance handlers.
 *
 * Callers can inject custom country variants, tenant-specific overrides, or test
 * subclasses without mutating global state:
 *
 * ```ts
 * const registry = createDefaultCountryFinanceRegistry({ now: () => fixedDate })
 * registry.override('DE', new CustomBavariaDeHandler(deps))
 * ```
 */
export class CountryFinanceRegistry {
  private readonly handlers = new Map<EuUkCountryCode, CountryFinanceHandler>()
  private readonly factories = new Map<EuUkCountryCode, CountryFinanceHandlerFactory>()
  private readonly deps: CountryFinanceDeps

  constructor(deps: CountryFinanceDeps = {}) {
    this.deps = deps
  }

  register(handler: CountryFinanceHandler): this {
    this.factories.delete(handler.countryCode)
    this.handlers.set(handler.countryCode, handler)
    return this
  }

  registerFactory(factory: CountryFinanceHandlerFactory): this {
    const handler = factory(this.deps)
    this.factories.set(handler.countryCode, factory)
    this.handlers.set(handler.countryCode, handler)
    return this
  }

  /**
   * Explicitly override a registered country handler with a custom subclass or
   * bespoke modification (e.g. regional multiplier, custom export serializer,
   * or tenant-specific tax regime).
   */
  override(countryCode: EuUkCountryCode, handler: CountryFinanceHandler): this {
    if (handler.countryCode !== countryCode) {
      throw new Error(
        `Country handler mismatch: expected ${countryCode}, received ${handler.countryCode}`,
      )
    }
    this.factories.delete(countryCode)
    this.handlers.set(countryCode, handler)
    return this
  }

  has(countryCode: string): countryCode is EuUkCountryCode {
    return this.handlers.has(countryCode.toUpperCase() as EuUkCountryCode)
  }

  get(countryCode: string): CountryFinanceHandler {
    const normalized = countryCode.trim().toUpperCase() as EuUkCountryCode
    const handler = this.handlers.get(normalized)
    if (!handler) {
      throw new Error(`Unsupported finance jurisdiction: ${countryCode}`)
    }
    return handler
  }

  getOptional(countryCode: string | null | undefined): CountryFinanceHandler | undefined {
    if (!countryCode) return undefined
    return this.handlers.get(countryCode.trim().toUpperCase() as EuUkCountryCode)
  }

  listSupportedCountries(): EuUkCountryCode[] {
    return [...this.handlers.keys()].sort()
  }

  listHandlers(): CountryFinanceHandler[] {
    return this.listSupportedCountries().map(code => this.handlers.get(code)!)
  }

  /**
   * Create a child registry inheriting all current handlers so per-request or
   * per-entity overrides never mutate the shared parent registry. Factory-backed
   * handlers are freshly constructed with the merged depsOverride.
   */
  fork(depsOverride?: CountryFinanceDeps): CountryFinanceRegistry {
    const mergedDeps = depsOverride ? { ...this.deps, ...depsOverride } : this.deps
    const child = new CountryFinanceRegistry(mergedDeps)
    for (const [code, handler] of this.handlers.entries()) {
      const factory = this.factories.get(code)
      if (factory) {
        child.registerFactory(factory)
      } else {
        child.register(handler)
      }
    }
    return child
  }
}
