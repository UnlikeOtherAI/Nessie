import type enGB from '../i18n/locales/en-GB/native.json'

/** Fill app identity without consuming other placeholders, such as {version}. */
export const nativeAppCopy = (copy: typeof enGB, appName: string): typeof enGB => ({
  ...copy,
  updates: { ...copy.updates, title: copy.updates.title.replace('{app}', appName) },
  connection: { ...copy.connection, title: copy.connection.title.replace('{app}', appName) },
})
