import Foundation

func recordsSegment(_ value: String) -> String {
  ClientsLink.segment(value)
}

func recordsURL(_ path: String, _ params: [String: String]) -> String {
  var components = URLComponents()
  components.queryItems = params.sorted { $0.key < $1.key }.compactMap {
    $0.value.isEmpty ? nil : URLQueryItem(name: $0.key, value: $0.value)
  }
  guard let query = components.percentEncodedQuery, !query.isEmpty else { return path }
  return path + "?" + query.replacingOccurrences(of: "+", with: "%2B")
}

struct RecordsScope {
  let kind: String
  let provider: String
  let team: String
  let object: String
  var identity: String { recordsSegment(provider) + "/" + recordsSegment(team) }
  var profile: String { "/api/v1/comms/crm-profiles/" + identity }
  var base: String {
    "/api/v1/comms/crm-records/" + kind + "/" + identity
      + (object.isEmpty ? "" : "/objects/" + recordsSegment(object))
  }
  func recordPath(_ id: String) -> String { base + "/records/" + recordsSegment(id) }

  func accepts(_ response: ChatValue, id: String) -> Bool {
    let schema = response["schema"]
    return response["record"].id == id && schema["provider"].text == provider && schema["teamId"].text == team
      && (object.isEmpty || schema["objectId"].text == object)
  }

  func directory(_ id: String) -> String { "/comms/objects/" + identity + "/" + recordsSegment(id) }
  func detail(_ object: String, _ id: String) -> String {
    "/comms/records/" + identity + "/" + recordsSegment(object) + "/" + recordsSegment(id)
  }
  var fields: String { recordsURL("/comms/fields/" + kind, ["team": team, "object": object]) }
  func forObject(_ id: String) -> Self {
    Self(kind: "objects", provider: provider, team: team, object: id)
  }
}
