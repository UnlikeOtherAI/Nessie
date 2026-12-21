import Foundation

func financeCopy(_ key: String) -> String { key }

let id = "902e1ab8-8846-407e-88b6-548dfc982a82"
precondition(FinanceRoute("/finance/live/month-end")?.section == .monthEnd)
precondition(FinanceRoute("/finance/live/month-end?month=2024-02")?.section == .monthEnd)
precondition(FinanceRoute("/finance/live/month-end?month=0000-01") == nil)
precondition(FinanceRoute("/finance/live/month-end?month=2025-13") == nil)
precondition(FinanceRoute("/finance/live/month-end?month=2025-12&month=2025-11") == nil)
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
precondition(FinanceRoute("/finance/live/cash/receipts?status=wrong") == nil)
precondition(FinanceRoute("/finance/live/cash/transactions?tagId=no") == nil)
precondition(FinanceRoute("/finance/live/cash/suppliers?categoryId=" + id) == nil)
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
let source = ChatValue.object(["id": .string(id), "currency": .string("GBP"), "title": .string("Business")])
let other = "7f2dfca1-4737-410e-9519-a33f9523c492"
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
print("Finance routes, amounts, time and cash entry checks passed")
