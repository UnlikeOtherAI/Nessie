import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { ExecutorSsoVerificationSchema } from '@nessie/executor-protocol'
import { sendApiError } from '../lib/api.js'
import { payslipProof, verifyPayslipAccess } from '../services/finance-employee/presence.js'
import { hasOwnPayrollSlips, listOwnPayrollSlips, readOwnPayrollSlip } from '../services/finance-payroll/own.js'
import { payrollPayslipFileName } from '@nessie/schemas/finance-payroll-records'
import { payslipView, readablePayslip } from '../services/finance-payroll/payslip-view.js'
import { employeeBoundary, noFields } from './finance-employee.js'
import { parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { registerPayrollDetailsRoutes } from './finance-payroll-details.js'
import type { RouteDeps } from './types.js'

export function registerOwnPayrollRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerPayrollDetailsRoutes(app, deps)
  const run = employeeBoundary(deps)
  const confirm = employeeBoundary(deps, { emptyBody: true })
  const base = '/api/v1/finance/me/payslips'
  const verification = z.object({ verification: ExecutorSsoVerificationSchema.optional() }).strict()
  app.post(base + '/verification', (req, res) => confirm(req, res, async access => {
    if (!parse(noFields, req.query, res)) return
    const body = parse(verification, req.body, res)
    if (!body) return
    const rules = deps.config.api.rateLimit
    if (!await guardAuthRequest(deps.rateLimiter, rateLimitForRules(rules, 'stepUpIp'), req, res, {
      account: rateLimitForRules(rules, 'stepUpAccount'), accountIdentity: access.actor.actor.actorId, auditContext: access.actor,
    })) return res
    return verifyPayslipAccess(deps, access, body.verification)
  }))
  app.get(base, (req, res) => run(req, res, async access => {
    if (!parse(noFields, req.query, res)) return
    const binding = { ...access.scope, uoaSubject: access.uoaSubject }
    const expiresAt = await payslipProof(deps.prisma, access)
    if (!expiresAt) return { ...access.scope, available: await hasOwnPayrollSlips(deps.prisma, binding),
      verifiedUntil: null, rows: [] }
    const rows = await listOwnPayrollSlips(deps.prisma, binding)
    const verifiedUntil = expiresAt && await payslipProof(deps.prisma, access)
    return { ...access.scope, available: rows.length > 0, verifiedUntil: verifiedUntil?.toISOString() ?? null,
      rows: verifiedUntil ? rows : [] }
  }))
  for (const download of [false, true]) app.get(base + '/:id' + (download ? '' : '/detail'), (req, res) => run(req, res, async access => {
    const params = parse(z.object({ id: z.string().uuid() }).strict(), req.params, res)
    if (!params || !parse(noFields, req.query, res)) return
    const refuse = () => sendApiError(res, 403, 'PAYSLIP_CONFIRMATION_REQUIRED', 'PAYSLIP_CONFIRMATION_REQUIRED')
    if (!await payslipProof(deps.prisma, access)) return refuse()
    const slip = await readOwnPayrollSlip(deps.prisma, { ...access.scope, uoaSubject: access.uoaSubject }, params.id)
    if (!slip) return sendApiError(res, 404, 'PAYSLIP_NOT_FOUND', 'PAYSLIP_NOT_FOUND')
    const view = await payslipView(deps.prisma, slip, access.scope)
    if (!download) {
      const verifiedUntil = await payslipProof(deps.prisma, access)
      return verifiedUntil ? { ...access.scope, verifiedUntil: verifiedUntil.toISOString(), view } : refuse()
    }
    await deps.prisma.$transaction(async tx => {
      await access.check(tx)
      await writeAuditEntryInTransaction(tx, { ...access.scope, actorType: 'user', actorId: access.actor.actor.actorId,
        action: 'finance.payslip_download', resourceType: 'payroll_payslip', resourceId: params.id, outcome: 'success',
        requestId: access.actor.actionContext.requestId, ipAddress: req.ip, userAgent: req.headers['user-agent'] ?? null })
    })
    await access.check(deps.prisma)
    if (!await payslipProof(deps.prisma, access)) return refuse()
    return res.type('text/plain; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="' + payrollPayslipFileName(view) + '"')
      .send(readablePayslip(view))
  }))
}
