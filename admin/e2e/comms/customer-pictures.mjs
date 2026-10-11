/*
 * Customer pictures in the Clients browser suite (dashboard.md §6): a Facebook
 * customer whose network picture is stored wears it in the Inbox row, the
 * reader and the customer panel; everyone else keeps the generated face.
 */

/** Where the fixture serves Casey Morgan's stored picture: its attachment thumbnail. */
export const CUSTOMER_PICTURE_URL = '/api/attachments/c0ffee00-0000-4000-8000-000000000001/thumbnail'

// A 96 × 96 JPEG portrait, so a loaded picture is visibly a photograph, not a face.
const PORTRAIT = Buffer.from([
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBD',
  'AQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABgAGAD',
  'ASIAAhEBAxEB/8QAGgAAAwEBAQEAAAAAAAAAAAAAAAMGBQcEAf/EADMQAAICAQIDAwoGAwAAAAAAAAECAAMEBREGIUESMZETFCJR',
  'YXGBocHRB0JTYrHhI1Jy/8QAGgEAAQUBAAAAAAAAAAAAAAAAAQACAwUGBP/EACERAAICAgIDAQEBAAAAAAAAAAABAgMRIQQFEiIx',
  'QWFx/9oADAMBAAIRAxEAPwDp7NFM0GaKZpdlEDNFM0GaKZoRAzRTNBmimaIAM0UzQZopmhEDNFM0GaKZohAzRTNBmimaERZM0UzQ',
  'ZopmjQgzRTNBmmXxBqlekaTkZtvMVr6K/wCzHkB4wNqKywxTk1FCtf4g0/RKg+fd2XYbrUo3dvcPqeUisn8Ta+2Rj6Y7J0Nl3ZPg',
  'Af5nPtSzsjUs23KzLDZdYdyT09g9QjMTSNSzEDYmn5l6nrVSzD5CU1vYWN+mkXlPW1xXvtl5T+JVTMPONNsQdSlob5ECUmjcR6dr',
  'Ho4l21225qsHZfw6/CcjyNB1jHrL5GlZ9SDvZ8d1HiRPBTY9Nq2VOyWId1ZTsQYK+wsT9toNvW1SXrpnfWaKZpi8KawdY0hLrNvO',
  'Kz5O0DqR1+ImqzS7hNTipR+Mo5wcJOMvqBmimaDNFM0cRlkzRTNBmimaNCDNIjj/ABM7XMzTNF01O3ZazXWE8lRRsAzH1czLJmml',
  'olVfZtuCL5ZiELdSo5geJM4eysdfHbR39bBT5CTMThXgHSNCqR7alzc3va65QQD+1e4fz7ZXd3dCEyTk5PLNYkl8CSvF/BOmcQ0W',
  'P5JMbP23XIrXYk/uH5h85VQiUnF5Qmk/pwvgvEy9G1/U9KzkNdyIGYdDseRHsIaWLNNzi3T8fznH1IDbKVDjkj8yEhufuI+Zk8zT',
  'XdZPz46f+mT7OKjyGl/AZopmgzRTNLAryyZopmgzRTNGhBmnv0TIC3tUx5PzHvEy2aLLlWBUkEcwRIeRQr63W/0n49zosVi/CzhM',
  'rTtXrtUJksEs7u0e5vtNUEEbg7iY6+iyiXjYsGvpvhfHyg8hCBIAJJ2A6zD1fXasdGrxGFlx5doc1X7xUcey+XjWsiuvroj5TeDw',
  'cWZYsyUx0O4qG7e8ydZp9scuxZiSxO5J6xLNNlxqFRUq1+GP5Fzvsdj/AEGaKYwYxbNJyAsWaKZoM0UzRoQZopmgzTG1jX8DTN1y',
  'Lu1b+lX6Tf18Ym8BSb0jUZoLk3VD/FbYn/LETn+bxzexIw8WtF9dpLHwG0y7OLNXc7jIRPYta/USOU4PT2TRpsW1o6ffk3Wja26x',
  'x+5iZ5Wac4TinVlPpXo/satfoJ78bjG4EDLxkceuslT4HeGM4LS0CVNj29lmzRTGZ+n6zh6hyot2s/Tfk39/Cexmkqafwhaa0wZo',
  'pmgzRTNCAsWaKZoM0leO9XbB04Y9DbX5O67jvVep+njGN4WR8Y+TwjL4s4sbyj4elPsBye9evsX7+Eh2JZiWJJPMk9Z8hOaUnL6d',
  '0IKKwghCEaPCEIRCPoJBBBII7iJTaFr7Flx89tweS2n+D95MQjoycXlDJwU1hnS2aJZpkcO55ycQ1WHeyrlueo6TSZp2ReVk4JRc',
  'Xhn/2Q==',
].join(''), 'base64')

/** Answers the thumbnail request the way the API does, or nothing for any other path. */
export const respondCustomerPicture = (route, pathname) => pathname === CUSTOMER_PICTURE_URL
  ? route.fulfill({ body: PORTRAIT, contentType: 'image/jpeg', status: 200 })
  : null

const loadedPicture = (scope, name) => scope.locator(`img[alt="${name}"]`).first()

const assertLoaded = async (picture, where) => {
  await picture.waitFor()
  const width = await picture.evaluate(async (image) => {
    await image.decode().catch(() => undefined)
    return image.naturalWidth
  })
  if (width !== 96) throw new Error(`${where}: the stored picture did not load (naturalWidth ${width})`)
}

/**
 * With Casey Morgan's conversation open and its customer panel showing: the
 * picture fills the Inbox row, the reader header and the panel, and the
 * customers with none wear a generated face and no picture.
 */
export const assertCustomerPictures = async (page, fixture, shot) => {
  const row = page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`, {
    hasText: 'Please check the launch page.',
  })
  await assertLoaded(loadedPicture(row, 'Casey Morgan'), 'Inbox row')
  await assertLoaded(loadedPicture(page.locator('.comms-reader-header'), 'Casey Morgan'), 'reader header')
  const panel = page.getByRole('region', { name: 'Customer', exact: true })
  await assertLoaded(loadedPicture(panel, 'Casey Morgan'), 'customer panel')
  for (const name of ['Morgan Ruiz', 'Jamie Chen']) {
    const other = page.locator('a[href^="/comms/conversations/"]', { hasText: name }).first()
    await other.locator('svg[data-face]').first().waitFor()
    if (await other.locator('img').count() !== 0) throw new Error(`${name} shows a picture they do not have`)
  }
  await shot(page, 'customer-pictures-desktop')
}
