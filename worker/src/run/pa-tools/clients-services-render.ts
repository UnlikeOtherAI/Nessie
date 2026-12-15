import type { CommsServiceField } from '@nessie/schemas'

import type { OfferedService } from '../../control/clients-service-offer.js'

/*
 * `clients_services`' answer: one block per service the channel offers, with
 * the exact field names a request's `input` must use. Names a manager typed are
 * quoted, so they read as labels wherever they are printed.
 */

const fieldWords = (field: CommsServiceField): string => {
  const kind = field.type === 'date' ? 'date as YYYY-MM-DD'
    : field.type === 'time' ? 'time as HH:MM'
      : field.type === 'integer' ? 'whole number'
        : field.type === 'enum' ? `one of ${field.options.map((option) => JSON.stringify(option)).join(', ')}`
          : `text, at most ${field.maxLength} characters`
  return `${JSON.stringify(field.name)} (${kind}, ${field.required ? 'required' : 'optional'})`
}

export const renderClientsServices = (channel: string, services: readonly OfferedService[]): string => {
  if (services.length === 0) return `${channel} offers no services for customers to request.`
  return [
    `Services on ${channel} (${services.length}). Propose one only when the customer asks for it, with `
      + 'clients_service_request, its serviceId and one input value per field name below.',
    ...services.flatMap((service) => [
      `- serviceId: ${service.id} · ${JSON.stringify(service.name)} · `
        + `${service.effect === 'act' ? 'makes a change' : 'looks something up'} · `
        + `${service.approval === 'ask' ? 'a person approves each request first' : 'runs without a person'}`
        + `${service.identity === 'sender' ? ' · acts for this customer\'s own address' : ''}`,
      `  Fields: ${service.fields.length ? service.fields.map(fieldWords).join('; ') : 'none'}`,
    ]),
  ].join('\n')
}
