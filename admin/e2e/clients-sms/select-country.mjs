const countries = new Intl.DisplayNames(['en-GB'], { type: 'region' })

export const numberCountry = (scope) => scope.getByRole('combobox', { name: 'Number country', exact: true })
export const allCountries = (scope) => scope.getByRole('switch', { name: 'Show all countries', exact: true })
export const countryOption = (scope, code) => scope.getByRole('option', { name: countries.of(code), exact: true })

export const selectNumberCountry = async (scope, code, { showAll = false } = {}) => {
  if (showAll && !await allCountries(scope).isChecked()) await allCountries(scope).click()
  const input = numberCountry(scope)
  await input.click()
  await input.fill(code)
  await countryOption(scope, code).click()
}
