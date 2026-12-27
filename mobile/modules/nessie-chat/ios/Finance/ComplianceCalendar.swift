import Foundation

func deadlineSaveFailure(_ key: String) -> String {
  switch key {
  case "compliance.errors.unavailable", "compliance.errors.fetchFailed", "compliance.errors.adapterUnavailable":
    return "employee.uncertain"
  default: return key
  }
}

func complianceDays(_ text: String) -> [Int]? {
  if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return [] }
  let entries = text.components(separatedBy: ",")
  guard entries.count <= 12 else { return nil }
  var days = Set<Int>()
  for entry in entries {
    let value = entry.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let day = Int(value), (0...365).contains(day) else { return nil }
    days.insert(day)
  }
  return days.sorted(by: >)
}
