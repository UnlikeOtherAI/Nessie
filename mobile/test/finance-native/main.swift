import Foundation

func financeCopy(_ key: String) -> String { key }

let id = "902e1ab8-8846-407e-88b6-548dfc982a82"
precondition(FinanceRoute("/finance/live/month-end")?.section == .monthEnd)
precondition(FinanceRoute("/finance/live/month-end?month=2024-02")?.section == .monthEnd)
precondition(FinanceRoute("/finance/live/month-end?month=0000-01") == nil)
precondition(FinanceRoute("/finance/live/month-end?month=2025-13") == nil)
precondition(FinanceRoute("/finance/live/month-end?month=2025-12&month=2025-11") == nil)
precondition(FinanceRoute("/finance/live/general-ledger")?.section == .ledger)
precondition(FinanceRoute("/finance/live/general-ledger/journals/new")?.section == .ledger)
precondition(FinanceRoute("/finance/live/general-ledger/history?throughSequence=4")?.section == .ledger)
precondition(FinanceRoute("/finance/live/general-ledger/sources?kind=native_document")?.section == .ledger)
precondition(FinanceRoute("/admin/finance?section=ledger&add=account")?.section == .ledger)
precondition(FinanceRoute("/finance/live/general-ledger/journals/other") == nil)
precondition(FinanceRoute("/finance/live/general-ledger/sources?kind=other") == nil)
precondition(FinanceRoute("/finance/live/general-ledger/history?before=01") == nil)
precondition(FinanceRoute("/admin/finance?section=ledger&add=other") == nil)
precondition(FinanceRoute("/finance/live/cash/transactions/" + id)?.section == .movement)
precondition(FinanceRoute("/finance/live/cash/accounts?proposal=" + id)?.section == .movement)
precondition(FinanceRoute("/finance/live/cash/transactions?proposal=bad") == nil)
precondition(FinanceRoute("/finance/live/cash/transactions/other") == nil)
precondition(FinanceRoute("/admin/finance?section=labels")?.section == .labels)
precondition(FinanceRoute("/admin/finance?section=labels&add=other") == nil)
precondition(FinanceRoute("/finance/live/cash/reports?flow=transfers&currency=KWD")?.section == .reports)
precondition(FinanceRoute("/finance/live/cash/reports?view=accounting&statement=earnings")?.section == .reports)
precondition(FinanceRoute("/finance/live/cash/reports?view=accounting&throughSequence=4") == nil)
precondition(FinanceRoute("/finance/live/cash/reports?since=2025-02-29") == nil)
precondition(FinanceRoute("/finance/live/cash/reports?flow=all") == nil)
precondition(FinanceRoute("/finance/live/cash/reports?view=accounting&activityPage=2") == nil)
precondition(FinanceRoute("/admin/finance?section=reporting&rateFrom=EUR&rateDate=2026-12-21")?.section == .reporting)
precondition(FinanceRoute("/admin/finance?section=reporting&ratePage=0") == nil)
precondition(FinanceRoute("/admin/finance?section=reporting&rateFrom=XYZ") == nil)
precondition(FinanceRoute("/finance/live/cash/receipts/edit/receipt?status=posted")?.section == .bookReceipt)
precondition(FinanceRoute("/finance/live/cash/receipts/4917d146-eda0-43bd-96f7-83f57ef98d94")?.section == .bookReceipt)
precondition(FinanceRoute("/finance/live/cash/receipts/edit/receipt?tab=review") == nil)
precondition(FinanceRoute("/finance/live/cash/receipts/unknown") == nil)
precondition(FinanceRoute("/finance/live/cash/templates/edit/createTemplate")?.section == .cashPlans)
precondition(FinanceRoute("/finance/live/cash/schedules?search=pay&page=2")?.section == .cashPlans)
precondition(FinanceRoute("/finance/live/cash/schedules/edit/schedule")?.section == .cashPlans)
precondition(FinanceRoute("/finance/live/cash/schedules/edit/postScheduled") == nil)
precondition(FinanceRoute("/finance/live/cash/templates/edit/editTemplate") == nil)
precondition(FinanceRoute("/finance/live/cash/schedules?account=unknown") == nil)
precondition(FinanceRoute("/finance/live/cash/suppliers/bills?since=2024-02-29")?.section == .payables)
precondition(FinanceRoute("/finance/live/cash/suppliers/11111111-1111-4111-8111-111111111111")?.section == .payables)
precondition(FinanceRoute("/finance/live/cash/suppliers/bills?since=2023-02-29") == nil)
precondition(FinanceRoute("/finance/live/cash/suppliers/11111111-1111-4111-8111-111111111111?bill=bad") == nil)
precondition(FinanceRoute("/finance/live/cash/suppliers/bills?until=2025-01-01&since=2025-01-02") == nil)
precondition(FinanceRoute("/finance/live/cash/reconciliation")?.section == .bank)
precondition(FinanceRoute("/finance/live/cash/reconciliation/import?tab=matched")?.section == .bank)
precondition(FinanceRoute("/finance/live/cash/reconciliation?tab=statements&page=2")?.section == .bank)
precondition(FinanceRoute("/finance/live/cash/reconciliation?tab=invalid") == nil)
precondition(FinanceRoute("/finance/live/cash/reconciliation?account=wrong") == nil)
precondition(FinanceRoute("/finance/live/cash/reconciliation/import?proposal=bad") == nil)
precondition(FinanceRoute("/admin/finance")?.section == .banks)
precondition(FinanceRoute("/admin/finance?section=banks")?.section == .banks)
precondition(FinanceRoute("/admin/finance?bankReturn=unknown") == nil)
precondition(FinanceRoute("/admin/finance?section=unknown") == nil)
precondition(FinanceRoute("/finance/live/clients")?.section == .customers)
precondition(FinanceRoute("/finance/live/clients?role=person")?.section == .customers)
precondition(FinanceRoute("/finance/live/clients?role=broken") == nil)
precondition(FinanceRoute("/finance/live/clients/deepcrm/bad") == nil)
precondition(FinanceRoute("/finance/live/drafts/" + id + "?tab=lines")?.recordID == id)
precondition(FinanceRoute("/finance/live/drafts/" + id + "?tab=unknown") == nil)
precondition(FinanceRoute("/finance/live/drafts?afterId=" + id + "&trail=" + id)?.section == .drafts)
precondition(FinanceRoute("/finance/live/drafts?trail=" + id) == nil)
var invoiceDraft = DraftContent()
precondition(!invoiceDraft.issues().isEmpty)
invoiceDraft.select("billTo", role: "business", reference: .reference(["nativeRecordId": "cedar/uk+4"]))
let copied: ChatValue = .object(["value": .string("Cedar"), "source": .object(["kind": .string("crm")])])
invoiceDraft.raw = invoiceDraft.raw.settingField("billTo.commercial.legalName", copied)
invoiceDraft["currency"] = "GBP"
invoiceDraft["billTo.commercial.legalName"] = "Cedar"
precondition(invoiceDraft.raw.atField("billTo.commercial.legalName") == copied)
invoiceDraft["serviceLocation.address.lines.1"] = "Station"
precondition(invoiceDraft.issues()["serviceLocation.address.countryCode"] != nil)
invoiceDraft["serviceLocation.address.countryCode"] = "GB"
precondition(invoiceDraft.normalized.atField("serviceLocation.address.lines.0.value").text == "Station")
invoiceDraft.addLine()
precondition(invoiceDraft.issues()["lines.0.tax"] == "tax")
invoiceDraft["lines.0.description"] = "Fare"
invoiceDraft["lines.0.quantity"] = "1.000001"
invoiceDraft["lines.0.unitPrice"] = "23.40000001"
invoiceDraft["lines.0.discountPercent"] = "100.000001"
invoiceDraft.changeTax(0, mode: "none", rates: [])
precondition(invoiceDraft.issues() == ["lines.0.discountPercent": "discountPercent"])
invoiceDraft["lines.0.discountPercent"] = "0"
let vat = DraftContent.rate().settingField("ratePercent", .string("20"))
invoiceDraft.changeTax(0, mode: "inclusive", rates: [vat, DraftContent.rate()])
precondition(invoiceDraft.issues()["lines.0.tax"] == "taxComponents")
invoiceDraft.changeTax(0, mode: "inclusive", rates: [vat])
precondition(invoiceDraft.issues().isEmpty)
invoiceDraft["lines.0.quantity"] = "0"
precondition(invoiceDraft.issues() == ["lines.0.quantity": "quantity"])
invoiceDraft.remove("lines", at: 0)
invoiceDraft.select("billTo", role: "person", reference: .reference(["nativeRecordId": "other"]))
precondition(invoiceDraft["billTo.commercial.legalName"].isEmpty)
precondition(FinanceRoute("/finance/live/drafts")?.section == .drafts)
precondition(FinanceRoute("/finance/live/invoices?tab=drafts")?.section == .drafts)
precondition(FinanceRoute("/finance/live/drafts?limit=100")?.section == .drafts)
precondition(FinanceRoute("/finance/live/drafts/" + id + "?proposal=" + id)?.section == .drafts)
precondition(FinanceRoute("/finance/live/drafts/" + id + "?proposal=bad") == nil)
precondition(FinanceRoute("/finance/live/drafts/new") == nil)
precondition(FinanceRoute("/finance/live/drafts?nativeObjectId=clients") == nil)
precondition(FinanceRoute("/finance/live/invoices?tab=drafts&client=x") == nil)
precondition(FinanceRoute("/finance/live/drafts?limit=0") == nil)
precondition(FinanceRoute("/finance/live/drafts?trail=abc") == nil)
precondition(FinanceRoute("/finance/live/invoices?tab=prepared")?.section == .preparations)
precondition(FinanceRoute("/finance/live/invoices/preparations?draftId=\(id)")?.section == .preparations)
precondition(FinanceRoute("/finance/live/credits/preparations?originalInvoiceId=\(id)")?.section == .preparations)
precondition(FinanceRoute("/finance/live/invoices/preparations/\(id)?mailProposal=\(id)")?.section == .preparations)
let historic = "/finance/live/invoices/" + id + "?knownThrough=2026-11-02T13:00:00.000Z"
precondition(FinanceRoute(historic)?.recordID == id)
precondition(FinanceRoute(historic.replacingOccurrences(of: "11-02", with: "02-30")) == nil)
let walked = "/finance/live/credits/preparations?cursor=a&page=3&trail=b&trail=c"
precondition(FinanceRoute(walked)?.section == .preparations)
precondition(FinanceRoute("/finance/live/credits/preparations?draftId=\(id)") == nil)
precondition(FinanceRoute("/finance/live/invoices/preparations/not-an-id") == nil)
precondition(FinanceRoute("/finance/live/invoices/preparations?cursor=a&page=2") == nil)
precondition(FinanceRoute("/finance/live/invoices/preparations?client=bad") == nil)
precondition(FinanceRoute("/finance/live/invoices/preparations/\(id)?evidenceProposal=bad") == nil)
precondition(FinanceRoute("/finance/live/invoices")?.section == .documents)
precondition(FinanceRoute("/finance/live/invoices?tab=issued")?.section == .documents)
precondition(FinanceRoute("/finance/live/credits")?.section == .documents)
precondition(FinanceRoute("/finance/live/credits?page=1&cursor=older")?.section == .documents)
precondition(FinanceRoute("/finance/live/invoices?throughSequence=0")?.section == .documents)
precondition(FinanceRoute("/finance/live/credits?tab=issued") == nil)
precondition(FinanceRoute("/finance/live/invoices?client=bad") == nil)
precondition(FinanceRoute("/finance/live/invoices?knownThrough=now") == nil)
precondition(FinanceRoute("/finance/live/invoices?throughSequence=9223372036854775808") == nil)
precondition(FinanceRoute("/finance/live/invoices?limit=15") == nil)
precondition(FinanceRoute("/finance/live/invoices?limit=101") == nil)
precondition(FinanceRoute("/finance/live/credits?throughSequence=01") == nil)
precondition(FinanceRoute("/finance/live/credits/new") == nil)
let paymentPoint = ["knownThrough": "2026-12-01T17:34:00.000Z", "effectiveThrough": "2026-12-02T17:34:00.000Z",
                    "throughSequence": "9223372036854775807"]
let cursors = ["opaque/&=+", "next%id"]
let paymentID = "2a47285e-37ab-4452-9b99-82e8f60f2366"
let paymentQuery = "&settlementThrough=14&settlementKnown=2026-12-01T17:34:00.000Z"
  + "&settlementEffective=2026-12-01T17:34:00.000Z"
let filteredPayments = SettlementAddress.filters(client: nil, page: cursors, point: paymentPoint) ?? [:]
let paymentPage = SettlementAddress(path: SettlementAddress.root, query: filteredPayments)
precondition(paymentPage?.bounds == paymentPoint && paymentPage?.trail == cursors)
precondition(FinanceRoute("/finance/live/settlements")?.section == .settlements)
precondition(FinanceRoute("/finance/live/settlements/\(paymentID)")?.section == .settlements)
precondition(FinanceRoute("/finance/live/settlements?applicationProposal=\(paymentID)")?.section == .settlements)
precondition(FinanceRoute("/finance/live/settlements?proposal=\(paymentID)")?.section == .settlements)
let secondPage = "/finance/live/settlements?settlementTrail=%5B%22after_4%22%5D\(paymentQuery)"
precondition(FinanceRoute(secondPage)?.section == .settlements)
precondition(FinanceRoute("/finance/live/settlements?settlementThrough=14") == nil)
precondition(FinanceRoute("/finance/live/settlements?settlementTrail=%5B%22abc%22%5D") == nil)
precondition(FinanceRoute("/finance/live/settlements?settlementTrail=%5B42%5D\(paymentQuery)") == nil)
precondition(FinanceRoute("/finance/live/settlements?settlementTrail=bad") == nil)
precondition(FinanceRoute("/finance/live/settlements?client=%7B%7D") == nil)
precondition(FinanceRoute("/finance/live/settlements/oops") == nil)
precondition(FinanceRoute("/finance/live/settlements/\(paymentID)?settlementThrough=2") == nil)
precondition(FinanceRoute("/finance/live/settlements?proposal=no") == nil)
precondition(FinanceRoute("/finance/live/settlements?applicationProposal=9") == nil)
precondition(FinanceRoute("/finance/live/settlements?settlementThrough=3\(paymentQuery)") == nil)
precondition(complianceDays("0, 30, 7, 30, 365") == [365, 30, 7, 0])
precondition(complianceDays("") == [])
for key in ["unavailable", "adapterUnavailable", "fetchFailed"] {
  precondition(deadlineSaveFailure("compliance.errors." + key) == "employee.uncertain")
}
for key in ["notFound", "invalid", "denied", "conflict"] {
  let failure = "compliance.errors." + key
  precondition(deadlineSaveFailure(failure) == failure)
}
precondition(complianceDays("-1") == nil && complianceDays("366") == nil && complianceDays("1.5") == nil)
precondition(complianceDays("0,1,2,3,4,5,6,7,8,9,10,11,12") == nil)
precondition(FinanceRoute("/finance/live/compliance")?.section == .compliance)
precondition(FinanceRoute("/finance/live/compliance?tab=registers")?.section == .compliance)
precondition(FinanceRoute("/finance/live/compliance?tab=catalogue")?.section == .compliance)
precondition(FinanceRoute("/finance/live/compliance?tab=all") == nil)
precondition(FinanceRoute("/finance/live/compliance?year=2026") == nil)
precondition(FinanceRoute("/admin/finance?section=entities")?.section == .businesses)
precondition(FinanceRoute("/admin/finance?section=entities&entityId=maple")?.section == .businesses)
precondition(FinanceRoute("/admin/finance?section=entities&add=1") == nil)
precondition(FinanceRoute("/admin/finance?section=access")?.section == .access)
precondition(FinanceRoute("/admin/finance?section=access&person=abc") == nil)
precondition(FinanceRoute("/admin/finance?section=payroll")?.section == .payrollSetup)
precondition(FinanceRoute("/admin/finance?section=employers&employer=new")?.section == .payrollSetup)
precondition(FinanceRoute("/admin/finance?section=employers&employer=bad") == nil)
precondition(FinanceRoute("/admin/finance?section=payroll&employer=new") == nil)
precondition(FinanceRoute("/finance/live/issuer")?.section == .issuer)
precondition(FinanceRoute("/admin/finance?section=issuer&tab=series")?.section == .issuer)
precondition(FinanceRoute("/admin/finance?section=issuer&tab=appearance")?.section == .issuer)
precondition(FinanceRoute("/admin/finance?section=issuer&tab=other") == nil)
precondition(FinanceRoute("/finance/live/issuer?proposal=X") == nil)
func paySample(_ gross: String, _ net: String) -> ChatValue {
  .object(["gross": .string(gross), "net": .string(net), "employerLiability": .string("0.125"), "lines": .array([
    .object(["kind": .string("earning"), "label": .string("Wage"), "amount": .string(gross)]),
    .object(["kind": .string("deduction"), "label": .string("Tax"), "amount": .string("0.125")]),
    .object(["kind": .string("employerLiability"), "label": .string("Tax"), "amount": .string("0.125")])
  ])])
}
let paymentRows = [paySample("9007199254740993.500", "9007199254740993.375"), paySample("-0.125", "-0.250")]
let sums = PayrollAmount.totals(paymentRows)
precondition(sums?.map(\.kind) == ["gross", "deduction", "employerLiability", "net", "employerCost"])
precondition(sums?[3].value == Decimal(string: "9007199254740993.125"))
precondition(sums?[4].value == Decimal(string: "9007199254740993.625"))
precondition(paymentRows.map(PayrollAmount.direction) == ["paymentDue", "paymentRecovery"])
precondition(PayrollAmount.direction(paySample("0.125", "0.000")) == "paymentNone")
precondition(PayrollAmount.totals([paySample("1.0001", "1")]) == nil)
let staffPath = "/finance/live/payroll"
for suffix in [
  "",
  "?tab=attention",
  "/runs/new",
  "/runs/new?from=\(id)&person=\(id)",
  "/runs/\(id)?tab=payments",
  "/runs/\(id)/correct",
  "/runs/\(id)/people/\(id)",
  "/runs/\(id)/import?kind=hours&import=\(id)",
  "/people/import?view=history",
  "/people/import?import=\(id)",
  "/payslips/\(id)"
] {
  precondition(FinanceRoute(staffPath + suffix)?.section == .payroll)
}
for suffix in [
  "?tab=other",
  "/runs/not-an-id",
  "/runs/new?from=\(id)",
  "/runs/\(id)?tab=other",
  "/runs/\(id)/people/missing",
  "/people/import?kind=hours",
  "/runs/\(id)/import?import=X",
  "/payslips/\(id)?tab=tax"
] {
  precondition(FinanceRoute(staffPath + suffix) == nil)
}
precondition(FinanceRoute("/finance/live/payroll/people")?.section == .payroll)
precondition(FinanceRoute("/finance/live/payroll/people/new")?.section == .payroll)
precondition(FinanceRoute("/finance/live/payroll/people/\(id)?tab=tax")?.section == .payroll)
precondition(FinanceRoute("/finance/live/payroll/people/\(id)?change=terms")?.section == .payroll)
precondition(FinanceRoute("/finance/live/payroll/people/other") == nil)
precondition(FinanceRoute("/finance/live/payroll/people/\(id)?change=other") == nil)
precondition(FinanceRoute("/finance/live/payroll/people/\(id)?reviewTerm=x") == nil)
precondition(FinanceRoute("/finance/live/cash/operations?key=" + id)?.section == .cashLookup)
precondition(FinanceRoute("/finance/live/cash/operations?key=bad") == nil)
precondition(FinanceRoute("/finance/live/cash/accounts/edit/account")?.section == .cashEdit)
precondition(FinanceRoute("/finance/live/cash/accounts/" + id + "/edit/entry")?.recordID == id)
precondition(FinanceRoute("/finance/live/cash/transactions/edit/transfer")?.section == .cashEdit)
precondition(FinanceRoute("/finance/live/cash/accounts/edit/renameAccount") == nil)
precondition(FinanceRoute("/finance/live/cash/accounts/other/edit/entry") == nil)
precondition(FinanceRoute("/finance/live/cash/accounts/" + id + "?page=2")?.recordID == id)
precondition(FinanceRoute("/finance/live/cash/transactions?schedule=" + id)?.section == .cash)
precondition(FinanceRoute("/finance/live/cash/receipts?status=posted")?.section == .cash)
let receiptScope = FinanceRoute("/finance/live/cash/receipts?entityId=uk&search=ink&page=2")
precondition(receiptScope?.clearedCashFilters == ["entityId": "uk", "status": "all"])
precondition(FinanceRoute("/finance/live/cash/receipts?status=all&entityId=uk")?.section == .cash)
let transactionScope = FinanceRoute("/finance/live/cash/transactions?entityId=uk&search=ink")
precondition(transactionScope?.clearedCashFilters == ["entityId": "uk"])
precondition(FinanceRoute("/finance/live/cash/receipts?status=wrong") == nil)
precondition(FinanceRoute("/finance/live/cash/transactions?tagId=no") == nil)
precondition(FinanceRoute("/finance/live/cash/suppliers?categoryId=" + id) == nil)
precondition(FinanceRoute("/finance/live?entityId=uk")?.section == .home)
precondition(FinanceRoute("/finance")?.section == .menu)
precondition(FinanceRoute("/finance/live?entityId=a&entityId=b") == nil)
precondition(FinanceRoute("/finance/live?teamId=other") == nil)
precondition(FinanceRoute("/finance/live/me?tab=time&period=" + id)?.section == .time)
precondition(FinanceRoute("/finance/live/payroll/time?department=" + id)?.section == .time)
precondition(FinanceRoute("/finance/live/payroll/time?person=me") == nil)
precondition(FinanceRoute("/finance/live/me?tab=time&department=" + id) == nil)
precondition(FinanceRoute("/finance/live/me?tab=details")?.section == .ownDetails)
precondition(FinanceRoute("/finance/live/me?tab=payslips")?.section == .ownPayslips)
precondition(FinanceRoute("/finance/live/me/payslips/" + id)?.recordID == id)
precondition(FinanceRoute("/finance/live/me/payslips/other") == nil)
precondition(FinanceRoute("/finance/live/me/payslips/" + id + "?entityId=uk")?.recordID == id)
precondition(FinanceRoute("/finance/live/me/receipts/" + id + "?entityId=uk")?.recordID == id)
precondition(FinanceRoute("/finance/live/me/receipts/new?entityId=uk&draft=" + id)?.creating == true)
precondition(FinanceRoute("/finance/live/me/payslips/" + id + "?entityId=uk&entityId=usa") == nil)
precondition(FinanceRoute("/finance/live/me")?.page == 1)
precondition(FinanceRoute("/finance/live/me?tab=receipts&page=2")?.page == 2)
precondition(FinanceRoute("/finance/live/me/receipts/" + id)?.recordID == id)
precondition(FinanceRoute("/finance/live/me/receipts/new?draft=" + id)?.creating == true)
precondition(FinanceRoute("/finance/live/cash/receipts?tab=review&submission=" + id)?.staff == true)
for path in ["/finance/live/me?page=0", "/finance/live/me/receipts/new?draft=unknown",
             "/finance/live/me?page=2&page=3", "/finance/live/me?teamId=another",
             "/finance/live/me/receipts/%2F", "/finance/live/cash/receipts?tab=review&submission="] {
  precondition(FinanceRoute(path) == nil, path)
}
precondition(financeDecimal("1,05", scale: 2) == "1.05")
precondition(financeDecimal("-0.00", scale: 2, signed: true) == nil)
precondition(financeDecimal("1.234", scale: 2) == nil)
precondition(financeDecimal("01", scale: 2) == nil)
precondition(financeDecimal("999999999999999999.12345678", scale: 8) != nil)
precondition(timeHours("23.99", extras: ["Weekend": "0.01"]) != nil)
precondition(timeHours("23.99", extras: ["Weekend": "0.02"]) == nil)
precondition(timeHours("7", extras: ["Weekend": "-2"]) == nil)
precondition(timeHours("7", extras: ["Weekend": "1.111"]) == nil)
let source = ChatValue.object(["id": .string(id), "currency": .string("GBP"), "title": .string("Business")])
let other = "7f2dfca1-4737-410e-9519-a33f9523c492"
let categoryRows = [id, other].map { ChatValue.object(["id": .string($0), "group": .string("category")]) }
let classification = ChatValue.object(["labels": .array(categoryRows), "write": .flag(true), "transfer": .flag(false),
                                       "money": .object(["amount": .string("-100"), "currency": .string("GBP")])])
var allocation = CashAllocation(.null)
precondition(allocation.command(classification) != nil)
allocation.splits = [CashPart(category: id, amount: "-25.50"), CashPart(category: other, amount: "-74.50")]
precondition(allocation.command(classification) != nil)
allocation.splits[1].amount = "-74.51"
precondition(allocation.command(classification) == nil)
allocation.splits = [CashPart(category: id, amount: "-120"), CashPart(category: other, amount: "20")]
precondition(allocation.command(classification) == nil)
allocation.splits = [CashPart(category: id, amount: "-50"), CashPart(category: id, amount: "-50")]
precondition(allocation.command(classification) == nil)
let ledgerRoot = "/finance/live/general-ledger"
precondition(FinanceRoute(ledgerRoot + "/journals/" + id + "?throughSequence=123")?.recordID == id)
precondition(FinanceRoute(ledgerRoot + "/sources?from=2026-02-29") == nil)
precondition(FinanceRoute(ledgerRoot + "/history?from=2026-02-28&until=2026-01-31") == nil)
let books = ChatValue.object(["canWrite": .flag(true), "accounts": .array([source, .object(["id": .string(other)])]),
                              "book": .object(["currency": .string("GBP"), "opensOn": .string("2025-01-01"),
                                               "closedThrough": .string("2026-10-31")])])
var journal = LedgerPosting(today: "2026-11-01")
journal.memo = "Travel"
journal.lines[0].account = id
journal.lines[1].account = other
journal.lines[0].amount = "10.50"
journal.lines[1].amount = "10.51"
precondition(journal.command(books, source: .null, matches: []) == nil)
journal.lines[1].amount = "10,5"
precondition(journal.command(books, source: .null, matches: []) != nil)
precondition(journal.entries(accounts: [id, other], currency: "GBP", expected: "12.30") == nil)
let prior = ChatValue.object(["date": .string("2026-10-14"), "postingAmount": .string("10.50"),
                              "ref": .object(["kind": .string("cash_entry"), "id": .string(id)])])
precondition(journal.command(books, source: prior, matches: []) == nil)
journal.priorReason = "Late receipt"
precondition(journal.command(books, source: prior, matches: [])?["kind"] as? String == "adjustment")
precondition(journal.command(books, source: prior, matches: [prior]) == nil)
journal.alias = "separate"
journal.separateReason = "Different train"
precondition(journal.command(books, source: prior, matches: [prior]) != nil)
let page = ChatValue.object(["write": .flag(true), "area": .string("transactions"), "selectedAccount": source])
var transfer = CashEntry(action: "transfer", page: page, today: "2026-12-21")
precondition(transfer.allowed(page))
precondition(!transfer.allowed(.object(["write": .flag(false)])))
transfer.values["amount"] = "100"
transfer.values["description"] = "Exchange"
transfer.pick("destination", source)
precondition(transfer.command == nil)
transfer.pick("destination", .object(["id": .string(other), "currency": .string("JPY")]))
precondition(transfer.command == nil)
transfer.values["receivedAmount"] = "19980.5"
precondition(transfer.command == nil)
transfer.values["receivedAmount"] = "19980"
transfer.values["feeAmount"] = "0.25"
precondition(transfer.command?["receivedAmount"] as? String == "19980")
precondition(transfer.command?["feeAmount"] as? String == "0.25")
transfer.values["amount"] = "-100"
precondition(transfer.command == nil)
var entry = CashEntry(action: "entry", page: page, today: "2026-12-21")
entry.values["amount"] = "-0,01"
entry.values["description"] = "Fee"
precondition(entry.command?["amount"] as? String == "-0.01" && entry.command?["supplierId"] is NSNull)
precondition(FinanceMonth("2024-02")?.until == "2024-02-29")
precondition(FinanceMonth("2100-02")?.until == "2100-02-28")
precondition(FinanceMonth("2026-01")?.previous == "2025-12")
precondition(FinanceMonth("2026-12")?.models.count == 29)
precondition(FinanceMonth("2027-01")?.models == ["internal"])
precondition(FinanceRoute("/finance/live/cash/accounts?search=A+B%2BC")?.params["search"] == "A B+C")
let templates = "/finance/live/cash/templates/" + id
let scheduled = "/finance/live/cash/schedules/" + id
precondition(FinanceRoute(templates + "/edit/use")?.recordID == id)
precondition(FinanceRoute(scheduled + "/edit/skipSchedule")?.recordID == id)
precondition(FinanceRoute(templates + "/edit/skipSchedule") == nil)
var cadence = CashCadence()
precondition(cadence.preview("2024-01-31", original: .null) == ["2024-01-31", "2024-02-29", "2024-03-31"])
cadence.shortMonth = "skip"
precondition(cadence.preview("2024-01-31", original: .null) == ["2024-01-31", "2024-03-31", "2024-05-31"])
cadence.unit = "year"
cadence.end = "count"
cadence.count = "2"
precondition(cadence.preview("2024-02-29", original: .null) == ["2024-02-29", "2028-02-29"])
cadence.end = "date"
cadence.until = "2024-01-01"
precondition(cadence.command(date: "2024-02-29") == nil)
let billMoney = ChatValue.object(["currency": .string("GBP"), "amount": .string("21.30")])
let payable = ChatValue.object(["id": .string(id), "revision": .number(7), "issuedOn": .string("2026-12-12"),
                                "total": billMoney, "due": billMoney])
var payment = PayableDraft(action: "payment", supplier: id, bill: payable)
payment.reference = "A"
payment.date = "2026-12-11"
payment.amount = "21.30"
payment.account = .object(["id": .string(id), "currency": .string("GBP")])
precondition(payment.command == nil)
payment.date = "2026-12-12"
precondition(payment.command?["expectedRevision"] as? Int == 7)
payment.amount = "21.31"
precondition(payment.command == nil)
payment.link = true
precondition(payment.command == nil)
payment.debit = .object(["date": .string("2026-12-13"), "money": billMoney,
                         "id": .string(id), "accountId": .string(id)])
precondition(payment.command?["date"] as? String == "2026-12-13")
precondition(payment.command?["existingEntryId"] as? String == id)
func bankEntry(_ key: String, _ amount: String) -> ChatValue {
  .object(["id": .string(key), "currency": .string("GBP"), "amount": .string(amount)])
}
var match = BankMatch(line: bankEntry("line", "-10.10"))
match.selected = [bankEntry("first", "-9.00"), bankEntry("second", "-1.09")]
precondition(match.command == nil)
match.selected[1] = bankEntry("first", "-1.10")
precondition(match.command == nil)
match.selected[1] = bankEntry("second", "-1.10")
precondition(match.command?["entryIds"] as? [String] == ["first", "second"])
let address = BankAddress(path: BankAddress.root + "/" + id, params: ["account": id])
precondition(address?.filters["lineId"] == id && address?.filters["accountId"] == id)
precondition(address?.filters["statementView"] == nil)
precondition(BankConsent.link("https://webform-sandbox.finapi.io/wf/" + id) != nil)
precondition(BankConsent.link("https://webform-live.finapi.io/wf/" + id + "/more") == nil)
precondition(BankConsent.link("https://example.com/wf/" + id) == nil)
let bankGrant = ChatValue.object(["canLink": .flag(true), "canDisconnect": .flag(false)])
let myBank = ChatValue.object(["own": .flag(true), "status": .string("pending")])
let sharedBank = ChatValue.object(["own": .flag(false), "status": .string("pending")])
precondition(BankConsent.allows("finish", row: myBank, data: bankGrant))
precondition(!BankConsent.allows("finish", row: sharedBank, data: bankGrant))
precondition(!BankConsent.allows("disconnect", row: sharedBank, data: bankGrant))
let customer = "/finance/live/clients/deepcrm/" + id + "/" + id + "/businesses/"
precondition(CustomerAddress(customer + "A%2FB%2B")?.record == "A/B+")
precondition(FinanceRoute(customer + "A%2FB%2B")?.section == .customers)
precondition(FinanceRoute(customer + "%2E%2E") == nil)
precondition(FinanceRoute(customer + "a/b") == nil)
let exchange = RateSelection(["rateFrom": "JPY", "rateTo": "EUR", "rateDate": "2026-12-21"])
precondition(exchange.command("0.000000000001", source: "Daily", previous: .null) != nil)
precondition(exchange.command("0.0000000000001", source: "Daily", previous: .null) == nil)
precondition(exchange.command("0", source: "Daily", previous: .null) == nil)
precondition(exchange.command("10000000000", source: "Daily", previous: .null) == nil)
precondition(exchange.command("1.23", source: " ", previous: .null) == nil)
precondition(exchange.conversion("2.01") == nil && exchange.conversion("-2") != nil)
let commitmentSample = ChatValue.object([
  "source": .string("Café/🚉"), "lines": .array([.flag(true), .null, .number(1)]), "amount": .string("12.30")
])
let observed = try FinanceCommitment.observation(team: id, reference: " Cafe\u{301}/Rail 551 ")
precondition(observed["reference"].text == "Café/Rail 551")
precondition(observed["sourceKey"].text == "a456101a-0b07-8ec3-983c-e50390463756")
precondition((try? FinanceCommitment.observation(team: id, reference: " ")) == nil)
let sampleHash = try FinanceCommitment.hash("invoice.prepare", command: commitmentSample)
precondition(sampleHash == "6e36dc3fafb9cf00978067607b56d5e8f6404e7ed59de03abab303a549d7db97")
precondition((try? FinanceCommitment.canonical(.number(1.1))) == nil)
let originalAmount = ChatValue.reference(["lineId": "rail", "netAmount": "9007199254740993.40"])
let creditFacts = CommercialFacts(credit: true, issuer: .null,
  record: ChatValue.null.settingField("calculation.lines", .array([originalAmount])),
  basis: .object(["priorCredits": .array([.reference(["lineId": "rail", "netAmount": "9007199254740993.39"])])]),
  series: [])
precondition(creditFacts.capacity()?["rail"] == "0.01")
precondition(CommercialFacts.positive("0.001", scale: 3) && !CommercialFacts.positive("0.0001", scale: 3))
precondition(!CommercialFacts.positive("0", scale: 6))
let emptyIssuer = IssuerForm(base: .null, form: IssuerForm.fields(.null))
let businessEntity = ChatValue.reference([
  "countryCode": "GB", "name": "Studio", "companyRegistrationNumber": "12345678",
  "currency": "GBP", "vatNumber": "GB999999973"
])
let prefill = emptyIssuer.prefill(businessEntity, touched: .array([.string("legalName")]))
precondition(prefill["legalName"] == nil && prefill["vatStatus"] == .string("registered"))
precondition(prefill["registrations"]?.items.count == 1 && prefill["taxRegistrations"]?.items.count == 1)
let issuerScope = ChatValue.object(["ledgerId": .string(id), "reference": .reference([
  "issuerId": id, "teamId": id, "organizationId": id
])])
let initialIssuer = try emptyIssuer.command(issuerScope, key: id)
precondition(initialIssuer["expectedConfigurationVersion"] == .number(0))
precondition(initialIssuer.atField("configuration.reference.configurationVersion") == .number(1))
precondition(initialIssuer["appearance"] == .null && initialIssuer["commercialProfile"] == .null)
for country in issuerCountries {
  let fields = IssuerForm.countryDefaults(country.code).reduce(emptyIssuer.form) { $0.settingField($1.key, $1.value) }
  let command = try IssuerForm(base: .null, form: fields).command(issuerScope, key: id)
  precondition(IssuerForm.fields(command)["rules"].text == "v2:" + country.code)
}
let invalidBank = emptyIssuer.form.settingField("ukAccountNumber", .string("123"))
precondition(IssuerForm(base: .null, form: invalidBank).errors == ["ukAccountNumber"])
let interval = emptyIssuer.form.settingField("vatEnd", .string("dated"))
  .settingField("vatFrom", .string("2026-12-21")).settingField("vatUntil", .string("2026-12-01"))
precondition(IssuerForm(base: .null, form: interval).errors.contains("vatUntil"))
let seriesDraft = ChatValue.reference(["kind": "credit", "prefix": "CR-", "firstNumber": "9223372036854775807"])
precondition(IssuerForm.seriesErrors(seriesDraft).isEmpty)
precondition(IssuerForm.seriesErrors(seriesDraft.settingField("firstNumber", .string("0"))) == ["firstNumber"])
financeBookChecks(id)
do {
  let scan = ChatValue.object([
    "supplier": .string("Station"), "vatAmount": .string("4.00"),
    "money": .object(["currency": .string("EUR"), "amount": .string("24.00")])
  ])
  let preferred = ["currency": "GBP"]
  precondition(receiptScanFields(scan, current: preferred, edited: [])["currency"] == "EUR")
  for field in ["currency", "amount", "vatAmount"] {
    let updates = receiptScanFields(scan, current: preferred, edited: [field])
    precondition(updates == ["merchant": "Station", "description": "Station"])
  }
  let same = receiptScanFields(scan, current: ["currency": "EUR"], edited: ["currency", "merchant"])
  precondition(same == ["amount": "24.00", "vatAmount": "4.00", "description": "Station"])
}
print("Finance routes, amounts, time and cash entry checks passed")
