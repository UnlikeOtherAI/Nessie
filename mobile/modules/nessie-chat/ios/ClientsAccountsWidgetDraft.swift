import Foundation

/// One change not yet acknowledged, by top-level field of the patch.
struct AccountsWidgetChange {
  let id = UUID()
  let fields: [String: ChatValue]
}

func accountsWidgetValue(_ value: Any) -> ChatValue {
  let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)
  return data.flatMap { try? JSONDecoder().decode(ChatValue.self, from: $0) } ?? .null
}

/// The record with every change still on its way laid over it. The page draws this and builds the next change
/// from it, so a second quick change never sends back the value the first one replaced (the web's draft).
func accountsWidgetDraft(_ record: ChatValue, _ pending: [AccountsWidgetChange]) -> ChatValue {
  guard case .object(var draft) = record else { return record }
  for change in pending {
    for (field, value) in change.fields {
      if ["appearance", "intake", "limits"].contains(field), case .object(let added) = value,
        case .object(let held) = draft[field] ?? .object([:]) {
        draft[field] = .object(held.merging(added) { $1 })
      } else {
        draft[field] = value
      }
    }
  }
  return .object(draft)
}

/// The wire takes a chosen folder by its id alone; the draft holds the whole folder, so it can be named.
func accountsWidgetWire(_ change: AccountsWidgetChange) -> [String: Any] {
  var body = change.fields.mapValues(accountsJSON)
  if let folders = change.fields["answerSources"] {
    body["answerSources"] = folders.items.map { ["spaceId": $0["spaceId"].text] }
  }
  return body
}
