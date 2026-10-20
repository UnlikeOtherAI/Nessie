const attribute = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll("'", '&#39;')

export const siteAgentSnippet = (scriptUrl: string, publicId: string): string =>
  `<script src="${attribute(scriptUrl)}" data-installation="${attribute(publicId)}" defer></script>`
