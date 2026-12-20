import { CountryFinanceRegistry } from './registry.js'
import type { CountryFinanceDeps } from './types.js'
import {
  FrCountryFinanceHandler,
  GbCountryFinanceHandler,
  IeCountryFinanceHandler,
} from './variants/west-islands.js'
import {
  BeCountryFinanceHandler,
  LuCountryFinanceHandler,
  NlCountryFinanceHandler,
} from './variants/west-benelux.js'
import {
  AtCountryFinanceHandler,
  CzCountryFinanceHandler,
  DeCountryFinanceHandler,
} from './variants/central-dach.js'
import {
  HuCountryFinanceHandler,
  PlCountryFinanceHandler,
  SkCountryFinanceHandler,
} from './variants/central-v4.js'
import {
  DkCountryFinanceHandler,
  FiCountryFinanceHandler,
  SeCountryFinanceHandler,
} from './variants/north-nordic.js'
import {
  EeCountryFinanceHandler,
  LtCountryFinanceHandler,
  LvCountryFinanceHandler,
} from './variants/north-baltic.js'
import {
  EsCountryFinanceHandler,
  ItCountryFinanceHandler,
  PtCountryFinanceHandler,
} from './variants/south-iberia.js'
import {
  CyCountryFinanceHandler,
  GrCountryFinanceHandler,
  MtCountryFinanceHandler,
} from './variants/south-med.js'
import {
  BgCountryFinanceHandler,
  HrCountryFinanceHandler,
  RoCountryFinanceHandler,
  SiCountryFinanceHandler,
} from './variants/east.js'

export { BaseCountryFinanceHandler, computeProgressiveBrackets, roundHalfUpMoney } from './base-handler.js'
export { CountryFinanceRegistry } from './registry.js'
export type {
  CountryExportArtifact,
  CountryExportDialect,
  CountryFinanceDeps,
  CountryFinanceHandler,
  CountryIdentifierCheck,
  CountryIdentifierInput,
  CountryJurisdictionSpec,
  ProgressiveBracket,
} from './types.js'

export {
  AtCountryFinanceHandler,
  BeCountryFinanceHandler,
  BgCountryFinanceHandler,
  CyCountryFinanceHandler,
  CzCountryFinanceHandler,
  DeCountryFinanceHandler,
  DkCountryFinanceHandler,
  EeCountryFinanceHandler,
  EsCountryFinanceHandler,
  FiCountryFinanceHandler,
  FrCountryFinanceHandler,
  GbCountryFinanceHandler,
  GrCountryFinanceHandler,
  HrCountryFinanceHandler,
  HuCountryFinanceHandler,
  IeCountryFinanceHandler,
  ItCountryFinanceHandler,
  LtCountryFinanceHandler,
  LuCountryFinanceHandler,
  LvCountryFinanceHandler,
  MtCountryFinanceHandler,
  NlCountryFinanceHandler,
  PlCountryFinanceHandler,
  PtCountryFinanceHandler,
  RoCountryFinanceHandler,
  SeCountryFinanceHandler,
  SiCountryFinanceHandler,
  SkCountryFinanceHandler,
}

/**
 * Construct a fresh DI registry pre-populated with all 28 EU27 + UK country
 * finance handler subclasses. Callers can inject custom overrides via
 * `registry.override(countryCode, customHandler)` or `registry.fork()`.
 */
export function createDefaultCountryFinanceRegistry(deps: CountryFinanceDeps = {}): CountryFinanceRegistry {
  return new CountryFinanceRegistry(deps)
    .register(new AtCountryFinanceHandler(deps))
    .register(new BeCountryFinanceHandler(deps))
    .register(new BgCountryFinanceHandler(deps))
    .register(new CyCountryFinanceHandler(deps))
    .register(new CzCountryFinanceHandler(deps))
    .register(new DeCountryFinanceHandler(deps))
    .register(new DkCountryFinanceHandler(deps))
    .register(new EeCountryFinanceHandler(deps))
    .register(new EsCountryFinanceHandler(deps))
    .register(new FiCountryFinanceHandler(deps))
    .register(new FrCountryFinanceHandler(deps))
    .register(new GbCountryFinanceHandler(deps))
    .register(new GrCountryFinanceHandler(deps))
    .register(new HrCountryFinanceHandler(deps))
    .register(new HuCountryFinanceHandler(deps))
    .register(new IeCountryFinanceHandler(deps))
    .register(new ItCountryFinanceHandler(deps))
    .register(new LtCountryFinanceHandler(deps))
    .register(new LuCountryFinanceHandler(deps))
    .register(new LvCountryFinanceHandler(deps))
    .register(new MtCountryFinanceHandler(deps))
    .register(new NlCountryFinanceHandler(deps))
    .register(new PlCountryFinanceHandler(deps))
    .register(new PtCountryFinanceHandler(deps))
    .register(new RoCountryFinanceHandler(deps))
    .register(new SeCountryFinanceHandler(deps))
    .register(new SiCountryFinanceHandler(deps))
    .register(new SkCountryFinanceHandler(deps))
}
