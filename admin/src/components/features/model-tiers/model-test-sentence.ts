import type { CatalogueModel, ModelTest } from './tier-plan-catalogue'
import type { Translate } from './tier-copy'

/** A test's answer as one sentence named by its model; the provider's own words stay verbatim. */
export const testSentence = (
  model: CatalogueModel,
  test: Extract<ModelTest, { kind: 'result' }>,
  t: Translate,
): string => {
  const seconds = (Math.round(test.latencyMs / 100) / 10).toFixed(1)
  if (test.ok) {
    return test.message
      ? t('models.testWorks', { model: model.displayName, reply: test.message, seconds })
      : t('models.testWorksNoReply', { model: model.displayName, seconds })
  }
  return test.message
    ? t('models.testFailed', { message: test.message, model: model.displayName, provider: model.providerDisplayName })
    : t('models.testFailedNoReason', { model: model.displayName, provider: model.providerDisplayName })
}
