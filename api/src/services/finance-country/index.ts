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
    .registerFactory(d => new AtCountryFinanceHandler(d))
    .registerFactory(d => new BeCountryFinanceHandler(d))
    .registerFactory(d => new BgCountryFinanceHandler(d))
    .registerFactory(d => new CyCountryFinanceHandler(d))
    .registerFactory(d => new CzCountryFinanceHandler(d))
    .registerFactory(d => new DeCountryFinanceHandler(d))
    .registerFactory(d => new DkCountryFinanceHandler(d))
    .registerFactory(d => new EeCountryFinanceHandler(d))
    .registerFactory(d => new EsCountryFinanceHandler(d))
    .registerFactory(d => new FiCountryFinanceHandler(d))
    .registerFactory(d => new FrCountryFinanceHandler(d))
    .registerFactory(d => new GbCountryFinanceHandler(d))
    .registerFactory(d => new GrCountryFinanceHandler(d))
    .registerFactory(d => new HrCountryFinanceHandler(d))
    .registerFactory(d => new HuCountryFinanceHandler(d))
    .registerFactory(d => new IeCountryFinanceHandler(d))
    .registerFactory(d => new ItCountryFinanceHandler(d))
    .registerFactory(d => new LtCountryFinanceHandler(d))
    .registerFactory(d => new LuCountryFinanceHandler(d))
    .registerFactory(d => new LvCountryFinanceHandler(d))
    .registerFactory(d => new MtCountryFinanceHandler(d))
    .registerFactory(d => new NlCountryFinanceHandler(d))
    .registerFactory(d => new PlCountryFinanceHandler(d))
    .registerFactory(d => new PtCountryFinanceHandler(d))
    .registerFactory(d => new RoCountryFinanceHandler(d))
    .registerFactory(d => new SeCountryFinanceHandler(d))
    .registerFactory(d => new SiCountryFinanceHandler(d))
    .registerFactory(d => new SkCountryFinanceHandler(d))
}
