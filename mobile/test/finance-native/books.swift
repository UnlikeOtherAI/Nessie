import Foundation

/// Which business a Finance request and a Finance address name.
func financeBookChecks(_ id: String) {
  let primary = ChatValue.object(["id": .string("one")])
  let other = ChatValue.object(["id": .string("two")])
  let linked = AppBooksChoice(firstID: primary.id, query: ["connection": other.id, "proposal": "review"])
  precondition(linked.connection(in: [primary]) == nil)
  precondition(linked.connection(in: [primary, other]) == other && linked.proposalID == "review")
  let picked = AppBooksChoice(firstID: primary.id)
  precondition(picked.connection(in: [other, primary]) == primary && picked.proposalID == nil)
  precondition(picked.connection(in: [other]) == nil)
  precondition(AppBooksChoice(firstID: primary.id, query: ["proposal": "review"]).proposalID == nil)
  precondition(FinanceBookPath.named("cash", id) == "cash?entityId=" + id)
  precondition(FinanceBookPath.named("/api/v1/finance/cash?area=accounts", id)
    == "/api/v1/finance/cash?area=accounts&entityId=" + id)
  precondition(FinanceBookPath.named("general-ledger/history", "a&b=c") == "general-ledger/history?entityId=a%26b%3Dc")
  precondition(FinanceBookPath.named("bank-connections", "") == "bank-connections?entityId=")
  precondition(FinanceBookPath.named("cash", nil) == "cash")
  precondition(FinanceBookPath.named("cash?entityId=" + id, "other") == "cash?entityId=" + id)
  for path in ["payroll", "payroll?entity=1", "payroll/access", "payroll/setup", "payroll/commands",
               "payroll/periods/1", "payroll/months/2026-11/working-papers", "/api/v1/finance/payroll/payslips/1"] {
    precondition(FinanceBookPath.named(path, id).hasSuffix("entityId=" + id), path)
  }
  // These take no business, and several refuse a request that names one.
  for path in ["entities", "me/receipts", "native/context", "cashier", "access/payroll", "payroll/time",
               "payroll/imports/people", "payroll/runs/1/people/2/calculation/apply", "payroll/detail-requests",
               "payroll/people/1/country-facts"] {
    precondition(FinanceBookPath.named(path, id) == path, path)
  }
  precondition(FinanceRoute("/finance/live/payroll")?.books == true)
  precondition(FinanceRoute("/finance/live/payroll/people/import")?.books == false)
  precondition(FinanceRoute("/finance/live/payroll/runs/" + id + "/import")?.books == false)
  precondition(FinanceRoute("/admin/finance?section=payroll")?.books == true)
  precondition(FinanceRoute("/finance/live/payroll/time")?.books == false)
  // The business a page works on, and its default once the remembered one is gone and forgotten.
  precondition(FinanceBookPath.current("linked", "chosen", "usual") == "linked")
  precondition(FinanceBookPath.current(nil, "chosen", "usual") == "chosen")
  precondition(FinanceBookPath.current(nil, nil, "usual") == "usual")
  precondition(FinanceBookPath.current(nil, nil, "") == nil && FinanceBookPath.current(nil, nil, nil) == nil)
  // A link to one record names its business; a list, a page of the person's own and a named link do not change.
  precondition(FinanceBookPath.record("/finance/live/cash/accounts/" + id, "b")
    == "/finance/live/cash/accounts/" + id + "?entityId=b")
  precondition(FinanceBookPath.record("/finance/live/cash/receipts?tab=review&submission=" + id, "b")
    == "/finance/live/cash/receipts?tab=review&submission=" + id + "&entityId=b")
  precondition(FinanceBookPath.record("/admin/finance?section=employers&employer=" + id, "b")
    .hasSuffix("&entityId=b"))
  for address in ["/finance/live/cash/accounts", "/finance/live/clients/" + id, "/finance/live/me/receipts/" + id,
                  "/finance/live/cash/accounts/" + id + "?entityId=a", "/admin/finance?bankReturn=" + id,
                  "/channels/" + id] {
    precondition(FinanceBookPath.record(address, "b") == address, address)
  }
  precondition(FinanceBookPath.record("/finance/live/cash/accounts/" + id, nil)
    == "/finance/live/cash/accounts/" + id)
  precondition(FinanceRoute("/finance/live/cash/accounts")?.books == true)
  precondition(FinanceRoute("/finance/live/me")?.books == false)
}
