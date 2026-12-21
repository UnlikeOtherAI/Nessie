import Foundation

func financeCopy(_ key: String) -> String { key }

let id = "902e1ab8-8846-407e-88b6-548dfc982a82"
precondition(FinanceRoute("/finance/live?entityId=uk")?.section == .home)
precondition(FinanceRoute("/finance")?.section == .home)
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
print("Finance route, amount and time checks passed")
