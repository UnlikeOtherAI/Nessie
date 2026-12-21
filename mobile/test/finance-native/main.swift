import Foundation

func financeCopy(_ key: String) -> String { key }

let id = "902e1ab8-8846-407e-88b6-548dfc982a82"
precondition(FinanceRoute("/finance/live/me?tab=details")?.section == .ownDetails)
precondition(FinanceRoute("/finance/live/me?tab=payslips")?.section == .ownPayslips)
precondition(FinanceRoute("/finance/live/me/payslips/" + id)?.recordID == id)
precondition(FinanceRoute("/finance/live/me/payslips/other") == nil)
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
print("Finance route checks passed")
