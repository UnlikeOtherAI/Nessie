import Foundation

struct CashPlanDraft: Equatable {
  let action: String
  let row: ChatValue
  var entry: CashEntry
  var cadence: CashCadence
  var kind: String
  var missed = "review"
  var template: Bool { ["createTemplate", "editTemplate", "archiveTemplate"].contains(action) }
  var recurring: Bool { ["schedule", "editSchedule"].contains(action) }
  var financial: Bool { recurring || ["createTemplate", "editTemplate", "use", "postScheduled"].contains(action) }

  init(action: String, row: ChatValue, today: String, account: ChatValue) {
    self.action = action
    self.row = row
    let saved = row["template"]
    if saved != .null {
      kind = saved["kind"].text
    } else if action == "createTemplate" {
      kind = "expense"
    } else {
      kind = row["destinationId"] == .null ? "entry" : "transfer"
    }
    cadence = CashCadence(row)
    entry = CashEntry(action: kind == "transfer" ? "transfer" : "entry", page: .null, today: today)
    if account != .null { entry.pick("account", account) }
    guard row != .null else { return }
    entry.values["name"] = row["title"].text
    entry.values["description"] = saved != .null ? saved["description"].text : row["title"].text
    entry.values["category"] = saved["categoryId"].text
    for key in ["amount", "receivedAmount", "feeAmount"] { entry.values[key] = row[key].text }
    if row["nextDate"] != .null { entry.values["date"] = row["nextDate"].text }
    entry.picks["account"] = .object(["id": row["accountId"], "title": row["account"], "currency": row["currency"]])
    if row["destinationId"] != .null {
      entry.picks["destination"] = .object(["id": row["destinationId"], "title": row["transferAccount"],
                                            "currency": row["destinationCurrency"]])
    }
    if saved["supplierId"] != .null {
      entry.picks["supplier"] = .object(["id": saved["supplierId"], "title": saved["supplier"]])
    }
  }

  mutating func changeKind(_ value: String) {
    kind = value
    entry.action = value == "transfer" ? "transfer" : "entry"
    entry.picks["destination"] = nil
    entry.picks["supplier"] = nil
    for key in ["category", "receivedAmount", "feeAmount"] { entry.values[key] = nil }
  }

  func fresh(_ current: ChatValue) -> Bool {
    row.id == current.id && row["template"]["revision"] == current["template"]["revision"]
      && row["schedule"]["revision"] == current["schedule"]["revision"] && row["nextDate"] == current["nextDate"]
  }

  private var templateCommand: [String: Any]? {
    var data: [String: Any] = ["action": action]
    if action != "createTemplate" {
      data["templateId"] = row.id
      data["expectedRevision"] = row["template"]["revision"].count
    }
    if action == "archiveTemplate" { return data }
    let name = (entry.values["name"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let label = (entry.values["description"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...240).contains(name.utf16.count), (1...240).contains(label.utf16.count),
      let scale = financeScales[entry.source], UUID(uuidString: entry.account.id) != nil else { return nil }
    data["kind"] = kind
    data["accountId"] = entry.account.id
    data["description"] = label
    data["name"] = name
    if let raw = entry.values["amount"], !raw.isEmpty {
      guard let amount = financeDecimal(raw, scale: scale, signed: true),
        amount.hasPrefix("-") == (kind == "expense"), amount.contains(where: { "123456789".contains($0) })
      else { return nil }
      data["amount"] = amount
    }
    if kind == "transfer" {
      guard let destination = entry.picks["destination"], destination.id != entry.account.id else { return nil }
      data["destinationId"] = destination.id
    } else {
      data["supplierId"] = entry.picks["supplier"]?.id
      if let category = entry.values["category"], !category.isEmpty { data["categoryId"] = category }
    }
    return data
  }

  var command: [String: Any]? {
    if action == "use" { return entry.command }
    if template { return templateCommand }
    var data: [String: Any] = ["action": action]
    if action != "schedule" {
      data["scheduleId"] = row.id
      data["expectedRevision"] = row["schedule"]["revision"].count
      data["expectedDate"] = row["nextDate"].text
    }
    if action == "resumeSchedule" { data["missed"] = missed }
    guard financial else { return data }
    guard let fields = entry.command, let date = fields["date"] as? String else { return nil }
    var correction = fields.filter { ["amount", "description", "receivedAmount", "feeAmount"].contains($0.key) }
    if action == "postScheduled" {
      if kind == "transfer", correction["feeAmount"] == nil { correction["feeAmount"] = NSNull() }
      data["correction"] = correction
    } else {
      guard let rule = cadence.command(date: date) else { return nil }
      data.merge(rule) { $1 }
      data.merge(correction) { $1 }
      data["date"] = date
      if action == "schedule" {
        data["accountId"] = fields["accountId"]
        data["destinationId"] = fields["destinationId"]
      }
    }
    return data
  }
}
