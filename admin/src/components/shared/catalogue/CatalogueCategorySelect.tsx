
/** The select's value for "no category narrowing" — never a real category. */
export const ALL_CATEGORIES_VALUE = '__all__'

export type CatalogueCategoryOption<TCategory extends string> = {
  /** The label with its count spelled out: "Finance (640)". */
  label: string
  /** A category, or ALL_CATEGORIES_VALUE for the "All" first option. */
  value: TCategory | typeof ALL_CATEGORIES_VALUE
}

type CatalogueCategorySelectProps<TCategory extends string> = {
  activeCategory: TCategory | null
  ariaLabel: string
  onSelect: (category: TCategory | null) => void
  /** "All categories" first, then one option per counted category in the store's fixed order. */
  options: readonly CatalogueCategoryOption<TCategory>[]
  /** `apps` gives `apps-category-select-wrap` and `apps-category-select`. */
  testIdPrefix: string
}

/**
 * The category narrowing, on the far right of the search row. A native select:
 * accessible by default, and one control rather than a chip per category. Its
 * first option is "All" — choosing it clears the narrowing (`null`), which is
 * the only way back.
 *
 * The wrapper carries the type scale for the same reason the search field's
 * does: the unlayered `select { font: inherit }` reset makes `text-sm` on the
 * control itself inert. `appearance-none` plus the painted chevron, because
 * the platform arrow ignores the theme's colours in the daylight theme.
 */
export const CatalogueCategorySelect = <TCategory extends string>({
  activeCategory,
  ariaLabel,
  onSelect,
  options,
  testIdPrefix,
}: CatalogueCategorySelectProps<TCategory>) => (
  <div className="w-full lg:w-auto lg:min-w-[12rem]" data-testid={`${testIdPrefix}-category-select-wrap`}>
    <select
      aria-label={ariaLabel}
      className="admin-input"
      data-testid={`${testIdPrefix}-category-select`}
      onChange={(event) => {
        const value = event.target.value
        onSelect(value === ALL_CATEGORIES_VALUE ? null : (value as TCategory))
      }}
      value={activeCategory ?? ALL_CATEGORIES_VALUE}
    >
      {options.map((option) => (
        <option key={option.value === ALL_CATEGORIES_VALUE ? 'all' : option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </div>
)
