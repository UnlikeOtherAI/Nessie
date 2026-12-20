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
function reinstantiateHandler(
  handler: CountryFinanceHandler,
  deps: CountryFinanceDeps,
): CountryFinanceHandler {
  const ctor = handler.constructor as (new (...args: unknown[]) => CountryFinanceHandler) | undefined
  if (typeof ctor !== 'function' || (ctor as unknown) === Object) {
    return handler
  }
  try {
    if (ctor.name === 'BaseCountryFinanceHandler') {
      return new ctor(handler.spec, deps)
    }
    if (ctor.length <= 1) {
      const rebuilt = new ctor(deps)
      if (rebuilt && rebuilt.countryCode === handler.countryCode) {
        return rebuilt
      }
    }
  } catch {
    // Keep existing instance when a custom subclass requires extra constructor arguments.
  }
  return handler
}

export class CountryFinanceRegistry {
  private readonly handlers = new Map<EuUkCountryCode, CountryFinanceHandler>()
  private readonly factories = new Map<EuUkCountryCode, CountryFinanceHandlerFactory>()
  private readonly deps: CountryFinanceDeps

  constructor(deps: CountryFinanceDeps = {}) {
    this.deps = deps
  }

  register(handler: CountryFinanceHandler): this {
    this.factories.set(handler.countryCode, deps => reinstantiateHandler(handler, deps))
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
   * Explicitly override a registered country handler with a custom subclass
   * instance or factory `(deps) => CountryFinanceHandler` (e.g. regional
   * multiplier, custom export serializer, or tenant-specific tax regime).
   */
  override(
    countryCode: EuUkCountryCode,
    handlerOrFactory: CountryFinanceHandler | CountryFinanceHandlerFactory,
  ): this {
    if (typeof handlerOrFactory === 'function') {
      const handler = handlerOrFactory(this.deps)
      if (handler.countryCode !== countryCode) {
        throw new Error(
          `Country handler mismatch: expected ${countryCode}, received ${handler.countryCode}`,
        )
      }
      this.factories.set(countryCode, handlerOrFactory)
      this.handlers.set(countryCode, handler)
      return this
    }
    if (handlerOrFactory.countryCode !== countryCode) {
      throw new Error(
        `Country handler mismatch: expected ${countryCode}, received ${handlerOrFactory.countryCode}`,
      )
    }
    this.factories.set(countryCode, deps => reinstantiateHandler(handlerOrFactory, deps))
    this.handlers.set(countryCode, handlerOrFactory)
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
