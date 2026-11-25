import { sampleQuote } from './quotes.mjs'
import { sampleStock, stockAddressPolicy, stockNumbers } from './stock.mjs'
import QRCode from 'qrcode'
import { randomUUID } from 'node:crypto'
import { eligibility } from './requirements.mjs'
import { agentId, teamId as agentTeamId, createState, makeApplication, makeNumber } from './seed.mjs'

const error = (message, status = 400, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) })
const requireRevision = (row, body) => {
  if (row.revision !== body.revision) throw error('This record changed. Refresh before saving again.', 409)
}
const missing = (requirement, application, business) => {
  // Internal keys are answered by the server; the registration authority needs the registered country.
  if (requirement.internal) return requirement.key === 'business_registration_identifier' && !business.country
  if (requirement.type === 'document') return !business.documents.some((document) => document.status === 'ready'
    && requirement.documentTypes.some((type) => type.value === document.kind)
    && application.documentIds.includes(document.id))
  if (requirement.type === 'select') {
    return !requirement.options.some((option) => option.value === application.fields[requirement.key])
  }
  return !application.fields[requirement.key]?.trim()
}
const validateApplication = (application, business) => {
  const issues = application.requirements.filter((requirement) => (!requirement.when
    || application.fields[requirement.when.key] === requirement.when.equals) && requirement.required
    && missing(requirement, application, business))
  if (issues.length) throw error('Complete: ' + issues.map((row) => row.label).join(', '))
}

export const createSmsApi = () => {
  let state = createState()
  const purchases = new Map()
  const addresses = new Map()
  const inquiries = new Map()
  const calls = []
  const evaluationFeedback = new Map()
  let fault = null
  // No billing region yet: prices refuse with BILLING_REGION_REQUIRED until one is set.
  let billingRegion = null
  let regionRequired = false
  // Numbers somebody else bought since the list was read: gone from the next read, refused when chosen.
  const taken = new Set()
  let requiresPayment = false
  // A server without the SMS provider: status says so to anyone, every other SMS route refuses.
  let configured = true
  const payments = new Map()
  const prepaid = new Map()
  const fundingKeys = new Set()
  // Answers before billing's payment page is readable: the next N payment answers carry no checkout address.
  let checkoutHidden = 0
  const checkoutUrl = (number) => {
    if (payments.get(number.operation.id) !== 'payment_required') return null
    if (checkoutHidden > 0) { checkoutHidden -= 1; return null }
    return 'https://checkout.stripe.com/c/pay/cs_test_sms_fixture'
  }
  const paymentResult = (number) => ({ id: number.id, operationId: number.operation.id,
    phoneNumber: number.number, paymentQuote: number.monthlyQuote,
    state: payments.get(number.operation.id) === 'not_started' ? 'payment_not_started' : number.operation.state,
    paymentState: payments.get(number.operation.id) === 'not_started' ? undefined : payments.get(number.operation.id),
    checkoutUrl: checkoutUrl(number) })
  const numberById = (id) => {
    const number = state.numbers.find((row) => row.id === id)
    if (!number) throw error('Number unavailable.', 404)
    return number
  }
  const applicationById = (id) => {
    const application = state.applications.find((row) => row.id === id)
    if (!application) throw error('Application unavailable.', 404)
    return application
  }
  const businessById = (id) => {
    const business = state.businesses.find((row) => row.id === id)
    if (!business) throw error('Business unavailable.', 404)
    return business
  }
  const readInventory = (application, query = new URLSearchParams()) => {
    if (application.status !== 'approved') throw error('Approval required.', 409)
    const { country, numberType } = application
    const matches = sampleStock.filter((row) => row.country === country && row.numberType === numberType)
    const stock = matches[0]
    if (!stock) throw error('No quote available for this number type.', 409)
    const numbers = matches.flatMap(stockNumbers).filter((row) => !taken.has(row.number)
      && !state.numbers.some((owned) => owned.number === row.number)
      && (query.get('allowCalls') !== 'true' || row.voice)
      && row.number.replace(/\D/g, '').includes(query.get('digits') ?? ''))
    if (regionRequired && !billingRegion) return { numbers, monthlyQuote: null, messageQuotes: [],
      quotation: 'unavailable', quotationIssue: 'BILLING_REGION_REQUIRED' }
    return { numbers, monthlyQuote: sampleQuote(country, 'monthly', stock.monthly, numberType),
      messageQuotes: stock.sms ? [sampleQuote(country, 'outbound', stock.segment, numberType),
        sampleQuote(country, 'inbound', country === 'GB' ? '0.008' : '0.012', numberType)] : [],
      quotation: 'available' }
  }
  const handle = async ({ path, method, body = {}, teamId, role, origin, query = new URLSearchParams() }) => {
    calls.push({ path, method }) // Do not log evidence, QR URLs, tokens or session data.
    const parts = path.split('/').filter(Boolean)
    const [, , resource, id, operation] = parts
    // Every SMS screen asks this first; an injected fault is meant for the request under test.
    if (resource === 'status') return { configured, quotation: configured ? 'available' : 'unavailable',
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' }
    if (fault) { const next = fault; fault = null; throw error(next, 503) }
    if (!configured) throw Object.assign(error('SMS provider is not configured', 503), { code: 'SMS_NOT_CONFIGURED' })
    if (resource === 'teams') {
      if (id !== teamId) throw error('Select this team before opening its numbers.', 403)
      if (parts[6] === 'agent-candidates') return { agents: [{ agentId, name: 'Alex Â· client assistant', visibility: 'team' }] }
      if (parts[6] === 'prepaid') {
        if (!['owner', 'admin'].includes(role)) throw error('Team management permission required.', 403)
        const number = numberById(parts[5])
        if (number.teamId !== teamId) throw error('Number unavailable.', 404)
        if (parts[7] === 'reconcile') return { id: number.id, state: 'checked' }
        const funding = prepaid.get(number.id) ?? { incoming: 'unavailable', outgoing: 'unavailable', reservedCredits: null }
        if (method === 'GET') return funding
        requireRevision(number, body)
        if (!fundingKeys.has(body.idempotencyKey)) {
          funding.incoming = 'active'
          funding.outgoing = body.authorizeAgent ? 'active' : funding.outgoing
          funding.reservedCredits = String(Number(funding.reservedCredits ?? 0) + Number(body.reserveCredits))
          prepaid.set(number.id, funding)
          fundingKeys.add(body.idempotencyKey)
        }
        return { id: number.id, operationId: body.idempotencyKey, state: 'active' }
      }
      if (method === 'GET') return { businesses: [], applications: [], teams: [],
        numbers: state.numbers.filter((row) => row.teamId === teamId && row.status !== 'released')
          .map((row) => ({ ...row, canManage: ['owner', 'admin'].includes(role) })) }
      if (role !== 'owner' && role !== 'admin') throw error('Team management permission required.', 403)
      const number = numberById(parts[5])
      if (number.teamId !== teamId) throw error('Number unavailable.', 404)
      requireRevision(number, body)
      if (body.agentId && (body.agentId !== agentId || teamId !== agentTeamId)) {
        throw error('This agent is not in the selected team.', 403)
      }
      if (parts[6] === 'voice-agent') {
        if (body.allowed && number.voiceCapable !== true) throw error('This number cannot receive calls.', 409)
        if (!body.allowed && body.agentId) throw error('Choose a valid call destination.', 400)
        if (body.allowed && !body.agentId && !number.personalOwnerSubject) {
          throw error('Choose a personal owner first.', 409)
        }
        number.voiceAllowed = body.allowed
        number.voiceAgentId = body.agentId
        number.voiceAgentName = body.agentId ? 'Alex Â· client assistant' : null
        number.voiceRevision = body.agentId ? (number.voiceRevision ?? -1) + 1 : null
        number.revision += 1
        return { id: number.id }
      }
      if (parts[6] === 'owner') {
        if (number.personalOwnerSubject && body.ownerSubject) {
          throw error('Remove the current owner first.', 409)
        }
        number.personalOwnerSubject = body.ownerSubject
        number.personalOwnerName = body.ownerSubject === 'alex-uoa-subject' ? 'Alex Example'
          : body.ownerSubject === 'sofia-uoa-subject' ? 'Sofia Rossi' : null
        number.agentId = null; number.agentName = null; number.automaticReplies = false
        number.voiceAllowed = false; number.voiceAgentId = null; number.voiceAgentName = null
        number.revision += 1
        return { id: number.id }
      }
      number.agentId = body.agentId
      number.agentName = body.agentId ? 'Alex Â· client assistant' : null
      number.automaticReplies = Boolean(body.mode === 'auto'
        && (body.agentId || number.personalOwnerSubject) && body.prepaidConsent)
      const funding = prepaid.get(number.id) ?? { incoming: 'unavailable', reservedCredits: null }
      funding.outgoing = (body.agentId || number.personalOwnerSubject) && body.prepaidConsent
        ? 'active' : 'revoked'
      prepaid.set(number.id, funding)
      number.revision += 1
      return { id: number.id }
    }
    if (!['owner', 'admin'].includes(role)) throw error('Organisation administrator required.', 403)
    // A register stand-in: one Czech company is found, nothing else is; nothing reaches ARES or Companies House.
    if (resource === 'registers') return { match: id === 'CZ' && operation === '00006947' ? {
      legalName: 'Ministerstvo financí', registrationNumber: '00006947', legalForm: 'company', address: { street: 'Letenská 525/15',
        city: 'Praha', region: 'Hlavní město Praha', postalCode: '118 00', country: 'CZ' } } : null }
    if (resource === 'countries' && operation === 'numbers') {
      const numbers = sampleStock.filter((stock) => stock.country === id).flatMap(stockNumbers)
        .filter((row) => !taken.has(row.number) && !state.numbers.some((owned) => owned.number === row.number))
      return { numbers, incomplete: id === 'FR' }
    }
    if (resource === 'countries' && operation === 'choices') {
      return { country: id, incomplete: id === 'FR', types: sampleStock.filter((row) => row.country === id)
        .map((row) => ({ numberType: row.numberType, sms: row.sms,
          voice: row.voice === true, addressPolicy: stockAddressPolicy(row) })) }
    }
    if (resource === 'countries') return id
      ? eligibility(undefined, [], query.get('numberType') ?? 'mobile').find((row) => row.country === id)
      : eligibility(undefined, [])
    if (resource === 'directory') {
      for (const application of state.applications) {
        if (application.verification.state === 'waiting' && Date.parse(application.verification.expiresAt) < Date.now()) {
          application.verification.state = 'expired'
          application.verification.url = null; application.verification.qrImage = null
          application.revision += 1
        }
      }
      return { ...state, numbers: state.numbers.map((row) => ({ ...row,
        agentId: null, agentName: null, automaticReplies: false })),
      // As the server projects it: the application's number, which is what keeps it from being cancelled.
      applications: state.applications.map((row) => ({ ...row,
        numberId: state.numbers.find((number) => number.applicationId === row.id)?.id ?? null })) }
    }
    if (resource === 'operations') {
      const number = state.numbers.find((row) => row.operation?.id === id)
      if (number) {
        if (payments.has(id)) {
          if (operation === 'payment-status') return paymentResult(number)
          if (operation === 'cancel-payment') {
            if (payments.get(id) === 'ended' || payments.get(id) === 'payment_required') {
              number.operation.state = 'cancelled'; payments.set(id, 'ended')
            } else {
              number.operation.state = 'payment_cancellation_pending'; payments.set(id, 'ending')
            }
            return paymentResult(number)
          }
          if (operation === 'continue') {
            if (payments.get(id) === 'not_started') {
              payments.set(id, 'payment_required')
              return paymentResult(number)
            }
            if (payments.get(id) !== 'paid') throw error('Payment has not been confirmed.', 409)
            number.operation.state = 'succeeded'
            number.status = 'setup'
            payments.set(id, 'active')
            return paymentResult(number)
          }
        }
        if (operation === 'resume') { number.operation = null; number.routingReady = true }
        number.revision += 1
        return { id: number.id }
      }
      const application = state.applications.find((row) => row.operation?.id === id)
      if (!application) throw error('Operation unavailable.', 404)
      if (operation === 'reconcile') application.operation.state = 'pending'
      else if (operation === 'resume' && application.operation.state === 'pending') {
        application.operation = null
        application.status = 'pending'
      } else throw error('Check the operation before continuing.', 409)
      application.revision += 1
      return { id: application.id }
    }
    if (resource === 'applications') {
      if (!id) {
        const country = eligibility(undefined, []).find((row) => row.country === body.country)
        if (!country || ['unknown', 'unavailable'].includes(country.state)) throw error('This country is not available.')
        const business = body.newBusiness ? { id: randomUUID(), revision: 1, name: '', country: '', registration: '',
          address: '', city: '', postalCode: '', website: '', representative: '', email: '',
          documents: [], addresses: [], archived: false, provisional: true } : businessById(body.businessId)
        const choice = eligibility(business, state.applications, body.numberType)
          .find((row) => row.country === body.country)
        if (choice.applicationId) return { id: choice.applicationId }
        if (body.newBusiness) state.businesses.push(business)
        const application = makeApplication(randomUUID(), business, body.country, 'draft', body.numberType, {})
        state.applications.push(application)
        return { id: application.id }
      }
      const application = applicationById(id)
      const business = businessById(application.businessId)
      if (operation === 'addresses') {
        const key = application.id + ':' + body.idempotencyKey
        const previous = addresses.get(key)
        if (previous) {
          if (previous.signature !== JSON.stringify(body)) throw error('Address request changed.', 409)
          return previous.result
        }
        const address = { id: randomUUID(), customerName: body.customerName, street: body.street,
          city: body.city, region: body.region, postalCode: body.postalCode, country: body.country,
          state: 'ready', operationId: null }
        business.addresses.push(address)
        const result = { id: address.id, state: address.state }
        addresses.set(key, { signature: JSON.stringify(body), result })
        return result
      }
      if (operation === 'documents') {
        requireRevision(application, body)
        if (!['draft', 'rejected'].includes(application.status)) throw error('This application is already submitted.', 409)
        if (!application.requirements.some((row) => row.documentTypes.some((type) => type.value === body.kind) && row.type === 'document')) {
          throw error('This document is not required by the application.')
        }
        if ((body.type && !['application/pdf', 'image/jpeg', 'image/png'].includes(body.type)) || body.size > 5_000_000) {
          throw error('Choose a PDF, JPEG or PNG under the demoâ€™s 5 MB limit.')
        }
        const document = { id: randomUUID(), name: body.name, kind: body.kind, hasFile: Boolean(body.type),
          status: 'ready', attributes: body.attributes ?? {}, uploadedAt: new Date().toISOString(), reason: null }
        application.documentIds = application.documentIds.filter((documentId) =>
          !business.documents.some((row) => row.id === documentId && row.kind === body.kind))
        business.documents.push(document)
        application.documentIds.push(document.id)
        application.issues = []; evaluationFeedback.delete(application.id)
        application.revision += 1; business.revision += 1
        return { id: document.id }
      }
      if (operation === 'inventory') return readInventory(application, query)
      if (operation === 'purchase') {
        if (purchases.has(body.idempotencyKey)) {
          const previous = purchases.get(body.idempotencyKey)
          if (previous.applicationId !== id || previous.signature !== JSON.stringify(body)) {
            throw error('Purchase request changed.', 409, 'OPERATION_KEY_REUSED')
          }
          const existing = numberById(previous.numberId)
          return existing.operation && payments.has(existing.operation.id)
            ? paymentResult(existing) : { id: existing.id }
        }
        if (application.status !== 'approved') throw error('Approval required.', 409, 'APPROVAL_REQUIRED')
        if (taken.has(body.number)) throw error('Phone number operation unavailable', 409, 'NUMBER_UNAVAILABLE')
        const inventory = readInventory(application)
        const selected = inventory.numbers.find((row) => row.number === body.number)
        if (!selected || (body.requireSms && !selected.sms)
          || ((body.requireVoice || body.allowCalls) && !selected.voice)
          || !inventory.monthlyQuote || inventory.monthlyQuote.id !== body.quoteId) {
          throw error('The number or quote is no longer available. Refresh the inventory.', 409)
        }
        if (!body.name?.trim() || !body.idempotencyKey) throw error('A name and purchase reference are required.')
        const number = makeNumber(randomUUID(), business, application, { number: body.number, name: body.name,
          smsCapable: selected.sms, voiceCapable: selected.voice, voiceAllowed: body.allowCalls === true,
          monthlyQuote: inventory.monthlyQuote,
          description: body.description, teamId: null, teamName: null, agentId: null, agentName: null,
          automaticReplies: false, status: 'setup', routingReady: false, registrationReady: false,
          serviceNumbers: [body.number], serviceName: body.name + ' messages' })
        state.numbers.push(number)
        purchases.set(body.idempotencyKey, { applicationId: id, numberId: number.id, signature: JSON.stringify(body) })
        if (requiresPayment) {
          number.operation = { id: randomUUID(), kind: 'acquire', state: 'awaiting_payment' }
          payments.set(number.operation.id, 'payment_required')
          return paymentResult(number)
        }
        return { id: number.id }
      }
      if (operation === 'refresh') {
        if (evaluationFeedback.has(id)) application.issues = evaluationFeedback.get(id)
        if (application.verification.expiresAt && Date.parse(application.verification.expiresAt) < Date.now()
          && application.verification.state === 'waiting') application.verification.state = 'expired'
        return { id }
      }
      requireRevision(application, body)
      if (operation === 'cancel') {
        if (state.numbers.some((row) => row.applicationId === application.id
          && ['active', 'setup', 'paused', 'suspended'].includes(row.status))) {
          throw Object.assign(error('A phone number uses this application.', 409), { code: 'APPLICATION_IN_USE' })
        }
        application.status = 'cancelled'
        application.history.push({ at: new Date().toISOString(), status: 'cancelled', detail: 'Cancelled in Nessie.' })
      } else if (operation === 'verification') {
        if (!['required', 'expired', 'failed'].includes(application.verification.state)) throw error('Verification is not available.')
        const token = randomUUID()
        const url = origin + '/api/sms-handoff/' + token
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()
        inquiries.set(token, { applicationId: id, expiresAt })
        application.verification = { ...application.verification, state: 'waiting', url, expiresAt,
          qrImage: await QRCode.toDataURL(url, { margin: 4, width: 240 }) }
      } else if (operation === 'save' || operation === 'draft') {
        if (!['draft', 'rejected'].includes(application.status)) {
          throw error('This application is already submitted.', 409)
        }
        const updated = { ...application, fields: body.fields, documentIds: body.documentIds }
        if (operation === 'save') validateApplication(updated, business)
        if (JSON.stringify(application.fields) !== JSON.stringify(body.fields)
          || JSON.stringify([...application.documentIds].sort()) !== JSON.stringify([...body.documentIds].sort())) {
          updated.issues = []; evaluationFeedback.delete(id)
        }
        Object.assign(application, updated)
        if (body.contactEmail !== undefined) application.contactEmail = body.contactEmail
        if (body.registeredCountry) business.country = body.registeredCountry
        if (business.provisional) Object.assign(business, { name: body.fields.business_name ?? '',
          registration: body.fields.business_registration_number ?? body.fields.business_id ?? '',
          representative: [body.fields.first_name, body.fields.last_name].filter(Boolean).join(' '),
          website: body.fields.business_website ?? '', email: body.fields.email ?? '' })
      } else if (operation === 'submit') {
        if (!['draft', 'rejected'].includes(application.status)) throw error('This application is already submitted.', 409)
        if (!body.contactEmail || !body.idempotencyKey) throw error('An application contact and submission reference are required.')
        validateApplication(application, business)
        if (!['not-required', 'verified'].includes(application.verification.state)) throw error('Complete identity verification first.')
        application.status = 'pending'
        application.contactEmail = body.contactEmail
        business.provisional = false
        application.submittedAt = new Date().toISOString()
        application.history.push({ at: application.submittedAt, status: 'pending', detail: 'Submitted for sample provider review.' })
      } else throw error('Unsupported operation.', 404)
      application.revision += 1
      return { id }
    }
    if (resource === 'numbers') {
      const number = numberById(id)
      requireRevision(number, body)
      if (number.status === 'released') throw error('This number has been released.', 409)
      if (operation === 'settings') {
        const team = state.teams.find((row) => row.id === body.teamId)
        if (body.teamId && !team) throw error('Team unavailable.', 404)
        if (number.teamId !== body.teamId) {
          number.agentId = null; number.agentName = null; number.automaticReplies = false
          number.voiceAgentId = null; number.voiceAgentName = null; number.voiceRevision = null
        }
        Object.assign(number, { name: body.name, description: body.description, teamId: body.teamId,
          teamName: team?.name ?? null, status: number.status === 'paused' ? 'paused' : body.teamId ? 'active' : 'setup' })
      } else if (operation === 'messaging') {
        if (!Number.isInteger(body.validityPeriod) || body.validityPeriod < 1 || body.validityPeriod > 36000) {
          throw error('Queue validity must be between 1 and 36,000 seconds.')
        }
        for (const sibling of state.numbers.filter((row) => row.serviceName === number.serviceName)) {
          sibling.smartEncoding = body.smartEncoding; sibling.validityPeriod = body.validityPeriod
          if (sibling.id !== number.id) sibling.revision += 1
        }
      } else if (operation === 'destinations') {
        const destination = number.destinations.find((row) => row.country === body.country)
        if (!destination || (body.enabled && destination.providerState !== 'ready')) {
          throw error('Twilio restriction prevents enabling this destination.')
        }
        destination.enabled = body.enabled
      } else if (operation === 'routing') {
        if (!number.teamId) throw error('Assign a team before setting up messaging.', 409)
        number.routingReady = true; number.operation = null
        number.status = number.status === 'paused' ? 'paused' : 'active'
      } else if (operation === 'pause') number.status = body.paused ? 'paused' : number.teamId ? 'active' : 'setup'
      else if (operation === 'release') {
        Object.assign(number, { status: 'released', teamId: null, teamName: null, agentId: null, agentName: null,
          automaticReplies: false, voiceAgentId: null, voiceAgentName: null, voiceRevision: null })
      } else throw error('Unsupported operation.', 404)
      number.revision += 1
      return { id }
    }
    throw error('Unknown mock route.', 404)
  }
  return { handle, calls, get state() { return state },
    reset: (scenario) => {
      state = createState(); calls.length = 0; inquiries.clear(); purchases.clear(); payments.clear()
      prepaid.clear(); fundingKeys.clear(); addresses.clear(); fault = null; taken.clear(); checkoutHidden = 0
      evaluationFeedback.clear()
      billingRegion = null; regionRequired = false
      requiresPayment = scenario === 'payment' || scenario === 'one-team'
      if (scenario === 'country-picker') {
        const [austrian, czech] = state.businesses
        Object.assign(austrian, { name: 'Sample Vienna business', country: 'AT' })
        const germanAddress = { ...czech.addresses[0], id: 'b1f0c2d3-1111-4aaa-8bbb-000000000003',
          country: 'DE', city: 'Berlin', street: 'Beispielstraße 1', postalCode: '10115' }
        czech.addresses.push(germanAddress)
        austrian.addresses.push({ ...germanAddress, id: 'b1f0c2d3-1111-4aaa-8bbb-000000000004', state: 'dispatching' })
      }
      if (scenario === 'capabilities') {
        requiresPayment = true
        const czech = state.businesses.find((row) => row.country === 'CZ')
        state.applications.find((row) => row.country === 'CZ' && row.businessId === czech.id).status = 'approved'
        for (const numberType of ['national', 'toll-free']) {
          state.applications.push(makeApplication(randomUUID(), czech, 'CZ', 'approved', numberType))
        }
      }
      if (scenario === 'one-team') state.teams = state.teams.slice(0, 1)
      configured = scenario !== 'unconfigured'
      if (scenario === 'evaluation-feedback') {
        const application = applicationById('b4360372-a950-4de6-8d08-f0e2763777d6')
        const business = businessById(application.businessId)
        business.documents = business.documents.filter((row) => row.kind === 'business_registration')
        application.documentIds = business.documents.map((row) => row.id)
        application.issues = [{ key: 'name_of_auth_rep_info', message: 'Add the identity document.' },
          { key: 'first_name', message: 'The document first name must match the business information.' },
          { key: 'last_name', message: 'The document last name must match the business information.' }]
        evaluationFeedback.set(application.id, [{ key: 'name_of_auth_rep_info', message: 'Add the identity document.' }])
      }
      if (scenario === 'legal') {
        const application = state.applications.find((row) => row.id === 'b4360372-a950-4de6-8d08-f0e2763777d6')
        application.requirements.find((row) => row.key === 'business_name_info').documentTypes[0].fields = [
          { key: 'address_sids', label: 'Evidence address', hint: '', required: true, type: 'address' },
        ]
        application.requirements.find((row) => row.key === 'name_of_auth_rep_info').documentTypes[0].fields = [
          { key: 'document_number', label: 'Identity document number', hint: '', required: true, type: 'text' },
        ]
      }
      if (scenario === 'submission') {
        const application = state.applications.find((row) => row.id === 'b4360372-a950-4de6-8d08-f0e2763777d6')
        application.status = 'draft'
        application.contactEmail = 'review@example.com'
        application.operation = { id: randomUUID(), kind: 'submission', state: 'uncertain' }
      }
      if (scenario === 'routing') {
        const number = state.numbers.find((row) => row.id === 'fabd48a1-edf1-4c02-8d96-149f39809735')
        number.status = 'setup'
        number.routingReady = false
        number.operation = { id: randomUUID(), kind: 'routing', state: 'uncertain' }
      }
      if (scenario === 'empty' || scenario === 'single') {
        state.businesses = scenario === 'empty' ? [] : state.businesses.filter((row) => row.id === '5cc81f55-3405-45e7-8685-112fe460ffff')
        const belongs = (row) => state.businesses.some((business) => business.id === row.businessId)
        state.applications = state.applications.filter(belongs)
        state.numbers = state.numbers.filter(belongs)
      }
    },
    verificationEvent: (id, status) => {
      const application = applicationById(id)
      for (const [token, inquiry] of inquiries) if (inquiry.applicationId === id) inquiries.delete(token)
      Object.assign(application.verification, { state: status, url: null, qrImage: null, expiresAt: null })
      application.revision += 1
    },
    failNext: (message) => { fault = message },
    takeNumber: (number) => { taken.add(number) },
    hideCheckout: (count) => { checkoutHidden = count },
    requireRegion: () => { regionRequired = true },
    billingRegion: (method, body, role) => {
      const manager = ['owner', 'admin'].includes(role)
      if (method === 'POST') {
        if (!manager) throw error('refused', 403, 'BILLING_ORG_MANAGER_REQUIRED')
        if (billingRegion && billingRegion !== body.region) throw error('refused', 409, 'BILLING_REGION_IMMUTABLE')
        billingRegion = body.region
      }
      return { region: billingRegion, currency: billingRegion ? { UK: 'GBP', US: 'USD', EUROPE: 'EUR' }[billingRegion] : null,
        suggested_region: 'UK', suggested_currency: 'GBP', suggested_from: 'billing_country',
        can_set: manager && !billingRegion }
    },
    acquisitionEvent: (id, status) => {
      const number = state.numbers.find((row) => row.operation?.id === id)
      if (!number || !payments.has(id)) throw error('Acquisition unavailable.', 404)
      number.operation.state = status
      number.status = status === 'failed' ? 'unacquired' : 'setup'
    },
    paymentEvent: (id, status) => {
      if (!payments.has(id)) throw error('Payment unavailable.', 404)
      payments.set(id, status)
    },
    providerEvent: (id, status) => {
      const application = applicationById(id)
      application.status = status; application.revision += 1
      application.issues = status === 'rejected' ? [{ key: 'name_of_auth_rep_info', message: 'Sample review: replace the illegible identity document.' }] : []
      if (status === 'rejected') {
        const document = businessById(application.businessId).documents.find((row) =>
          row.kind === 'government_issued_document' && application.documentIds.includes(row.id))
        if (document) { document.status = 'rejected'; document.reason = 'Sample review: evidence is illegible.' }
      }
      application.history.push({ at: new Date().toISOString(), status, detail: 'Simulated provider status update.' })
    },
    inquiry: (token, complete = false) => {
      const inquiry = inquiries.get(token)
      if (!inquiry || Date.parse(inquiry.expiresAt) < Date.now()) throw error('This sample verification link has expired.', 410)
      const application = applicationById(inquiry.applicationId)
      if (complete) { application.verification.state = 'verified'; application.revision += 1; inquiries.delete(token) }
      return application.id
    },
  }
}
