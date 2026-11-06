import type { FastifyInstance } from 'fastify'

/** Install only inside a provider callback scope; repeated fields cannot have ambiguous signatures. */
export const addTwilioFormParser = (scope: FastifyInstance): void => {
  scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 65536 },
    (_request, body, done) => {
      const fields: Record<string, string> = Object.create(null) as Record<string, string>
      for (const [key, value] of new URLSearchParams(String(body))) {
        if (Object.hasOwn(fields, key)) return done(Object.assign(new Error('Repeated form field refused'),
          { statusCode: 400 }))
        fields[key] = value
      }
      done(null, fields)
    })
}
