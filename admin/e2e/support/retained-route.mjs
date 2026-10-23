/** Wait for the production viewport to commit and settle on the named route. */
export const waitForRetainedRoute = (page, pathname) => page.waitForFunction(path =>
  [...document.querySelectorAll('[data-phone-navigation-layer="current"]')]
    .some(layer => layer.getAttribute('data-phone-navigation-pathname') === path), pathname)
