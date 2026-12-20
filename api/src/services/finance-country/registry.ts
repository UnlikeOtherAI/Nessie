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
type RegisteredHandlerEntry =
  | { kind: 'factory'; factory: CountryFinanceHandlerFactory }
  | { kind: 'instance'; handler: CountryFinanceHandler }

function reinstantiateHandler(
  handler: CountryFinanceHandler,
  deps: CountryFinanceDeps,
  strict: boolean,
): CountryFinanceHandler {
  const ctor = handler.constructor as (new (...args: unknown[]) => CountryFinanceHandler) | undefined
  const fail = (detail: string): never => {
    throw new Error(
      `override_requires_factory_for_fork_deps: ${handler.countryCode} handler (${detail})`
      + ' cannot be re-instantiated for fork(depsOverride); register or override with'
      + ' a factory (deps) => CountryFinanceHandler',
    )
  }
  if (typeof ctor !== 'function' || (ctor as unknown) === Object) {
    if (strict) fail('plain object instance')
    return handler
  }
  let failureReason = `constructor ${ctor.name || 'anonymous'} cannot accept depsOverride`
  try {
    if (ctor.name === 'BaseCountryFinanceHandler') {
      return new ctor(handler.spec, deps)
    }
    if (ctor.length <= 1) {
      const rebuilt = new ctor(deps)
      if (rebuilt && rebuilt.countryCode === handler.countryCode) {
        return rebuilt
      }
      failureReason = `constructor ${ctor.name || 'anonymous'} returned mismatched countryCode`
    } else {
      failureReason = `constructor ${ctor.name || 'anonymous'} requires ${ctor.length} arguments`
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    failureReason = `constructor ${ctor.name || 'anonymous'} threw: ${msg}`
  }
  if (strict) fail(failureReason)
  return handler
}

export class CountryFinanceRegistry {
  private readonly handlers = new Map<EuUkCountryCode, CountryFinanceHandler>()
  private readonly entries = new Map<EuUkCountryCode, RegisteredHandlerEntry>()
  private readonly deps: CountryFinanceDeps

  constructor(deps: CountryFinanceDeps = {}) {
    this.deps = deps
  }

  register(handler: CountryFinanceHandler): this {
    this.entries.set(handler.countryCode, { kind: 'instance', handler })
    this.handlers.set(handler.countryCode, handler)
    return this
  }

  registerFactory(factory: CountryFinanceHandlerFactory): this {
    const handler = factory(this.deps)
    this.entries.set(handler.countryCode, { kind: 'factory', factory })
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
      this.entries.set(countryCode, { kind: 'factory', factory: handlerOrFactory })
      this.handlers.set(countryCode, handler)
      return this
    }
    if (handlerOrFactory.countryCode !== countryCode) {
      throw new Error(
        `Country handler mismatch: expected ${countryCode}, received ${handlerOrFactory.countryCode}`,
      )
    }
    this.entries.set(countryCode, { kind: 'instance', handler: handlerOrFactory })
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
    const hasDepsOverride = depsOverride !== undefined && Object.keys(depsOverride).length > 0
    const mergedDeps = hasDepsOverride ? { ...this.deps, ...depsOverride } : this.deps
    const child = new CountryFinanceRegistry(mergedDeps)
    for (const [code, handler] of this.handlers.entries()) {
      const entry = this.entries.get(code)
      if (entry?.kind === 'factory') {
        child.registerFactory(entry.factory)
      } else {
        child.register(reinstantiateHandler(handler, mergedDeps, hasDepsOverride))
      }
    }
    return child
  }
}
