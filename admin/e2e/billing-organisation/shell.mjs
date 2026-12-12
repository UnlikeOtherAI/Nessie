/** Canonical theme bootstrap for billing journeys; other sidebar fixtures stay unchanged. */
export const respondBillingShell = async (route, shell) => {
  if (new URL(route.request().url()).pathname === '/api/v1/identity/themes') {
    return route.fulfill({ json: { data: { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true } } })
  }
  return shell.respond(route)
}

/** Capture the settled routed page, including the section being demonstrated on phones. */
export const captureBillingState = async (page, path, target) => {
  if (target) await target.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => [...document.querySelectorAll('.page-arrival')]
    .every((element) => !['holding', 'deciding'].includes(element.getAttribute('data-arrival')))
    && [...document.querySelectorAll('.page-arrival-content')]
      .every((element) => getComputedStyle(element).opacity === '1'))
  await page.screenshot({ path, fullPage: true, animations: 'disabled' })
}
