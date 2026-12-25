const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { adaptAdminSource } = require('./metro-admin-source')

// Metro starts its workers with this process's environment, which is how Sentry passes its own upstream too.
const upstream = require(process.env.NESSIE_ADMIN_UPSTREAM_TRANSFORMER)

module.exports = {
  ...upstream,
  transform: input => upstream.transform({ ...input, src: adaptAdminSource(input.src, input.filename) }),
  /** Metro keeps transformed files between runs. A change to these rules must not reuse them. */
  getCacheKey: () => {
    const hash = createHash('sha1').update(upstream.getCacheKey?.() ?? '')
    for (const file of ['metro-admin-source.js', 'metro-admin-views.js', 'metro-admin-transformer.js']) {
      hash.update(readFileSync(path.join(__dirname, file)))
    }
    return hash.digest('hex')
  },
}
