import { useTranslation } from 'react-i18next'

import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { StatGrid, StatTile } from '../../shared/StatTile'
import type { Coverage, CoverageRule } from '../../../lib/deep-test-model'
import { useDeepTestWords } from './deep-test-words'

/**
 * How thoroughly a review looked: which files it read, what each rule's checks
 * came to, and what it cannot tell the reader. It is what makes "nothing
 * found" mean something — or shows that it does not, for the part left out.
 */
export const ReviewCoverage = ({ coverage }: { coverage: Coverage }) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const { files } = coverage
  const count = (value: number) => <span className="tabular-nums">{words.number(value)}</span>
  return (
    <div className="grid gap-8" data-testid="deep-test-coverage">
      {files ? (
        <Section description={t('coverage.files.text', { total: words.number(files.total) })} title={t('coverage.files.title')}>
          <StatGrid>
            <StatTile detail={t('coverage.files.checkedDetail')} label={t('coverage.files.checked')}
              value={words.number(files.checked)} />
            <StatTile detail={t('coverage.files.contextDetail')} label={t('coverage.files.context')}
              value={words.number(files.context)} />
            <StatTile detail={t('coverage.files.leftOutDetail')} label={t('coverage.files.leftOut')}
              value={words.number(files.leftOut)} />
          </StatGrid>
        </Section>
      ) : null}

      <Section description={t('coverage.rules.text')} title={t('coverage.rules.title')}>
        <DataTable<CoverageRule>
          columns={[
            { key: 'rule', header: t('coverage.rules.rule'), render: (rule) => (
              <div className="grid min-w-0 gap-0.5">
                <span className="whitespace-normal font-medium text-[color:var(--tx)]">{rule.title}</span>
                <span className="text-xs text-[color:var(--tx3)] sm:hidden">
                  {t('coverage.rules.narrow', {
                    checked: words.number(rule.checked), passed: words.number(rule.passed),
                    problems: words.number(rule.problems), undecided: words.number(rule.undecided),
                  })}
                </span>
              </div>
            ) },
            { key: 'checked', header: t('coverage.rules.checked'), align: 'right', hideBelow: 'sm', width: '5.5rem',
              render: (rule) => count(rule.checked) },
            { key: 'passed', header: t('coverage.rules.passed'), align: 'right', hideBelow: 'sm', width: '5.5rem',
              render: (rule) => count(rule.passed) },
            { key: 'problems', header: t('coverage.rules.problems'), align: 'right', hideBelow: 'sm', width: '5.5rem',
              render: (rule) => (
                <span className={`tabular-nums ${rule.problems > 0 ? 'font-semibold text-[color:var(--danger-text)]' : ''}`}>
                  {words.number(rule.problems)}
                </span>
              ) },
            { key: 'undecided', header: t('coverage.rules.undecided'), align: 'right', hideBelow: 'sm', width: '6.5rem',
              render: (rule) => count(rule.undecided) },
          ]}
          empty={null}
          expandable={false}
          label={t('coverage.rules.title')}
          layout="fixed"
          rowKey={(rule) => rule.key}
          rows={[...coverage.rules]}
        />
      </Section>

      {coverage.limits.length ? (
        <Section title={t('coverage.limits.title')}>
          <ul className="grid max-w-3xl list-disc gap-2 pl-5 text-sm text-[color:var(--tx2)]">
            {coverage.limits.map((limit) => <li key={limit}>{limit}</li>)}
          </ul>
        </Section>
      ) : null}
    </div>
  )
}
