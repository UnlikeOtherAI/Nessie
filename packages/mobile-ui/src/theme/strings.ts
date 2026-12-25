/** The few words components say on their own. A host sets them once, in the app's language. */
export type NessieStrings = {
  retry: string
  loadMore: string
  loading: string
  cancel: string
  done: string
  close: string
  back: string
  clear: string
  search: string
  more: string
  previous: string
  next: string
  saving: string
  saved: string
  hue: string
  saturation: string
  lightness: string
  hexColour: string
  invalidColour: string
  pictureFailed: string
  saveFailed: string
  required: string
  show: string
  hide: string
  remove: string
  send: string
  decrease: string
  increase: string
  /** `%1$d` is the page shown and `%2$d` the number of pages. */
  pageOf: string
  /** `%d` is the largest count a badge spells out before it shows this. */
  countOverflow: string
}

export const defaultStrings: NessieStrings = {
  retry: 'Try again',
  loadMore: 'Load more',
  loading: 'Loading',
  cancel: 'Cancel',
  done: 'Done',
  close: 'Close',
  back: 'Back',
  clear: 'Clear',
  search: 'Search',
  more: 'More',
  previous: 'Previous',
  next: 'Next',
  saving: 'Saving…',
  saved: 'Saved',
  hue: 'Hue',
  saturation: 'Saturation',
  lightness: 'Lightness',
  hexColour: 'Hex colour',
  invalidColour: 'Use a hex colour, such as #2563eb.',
  pictureFailed: 'Couldn’t load the picture',
  saveFailed: 'Couldn’t save',
  required: 'Required',
  show: 'Show',
  hide: 'Hide',
  remove: 'Remove',
  send: 'Send',
  decrease: 'Decrease',
  increase: 'Increase',
  pageOf: 'Page %1$d of %2$d',
  countOverflow: '%d+',
}

/** “Page 2 of 7” in the host's words. */
export function formatPage(strings: NessieStrings, page: number, count: number): string {
  return strings.pageOf.replace('%1$d', String(page)).replace('%2$d', String(count))
}
