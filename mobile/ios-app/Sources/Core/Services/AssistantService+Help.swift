import CryptoKit
import Foundation
import NessieChat

/// Route matching, capability fingerprinting, state publishing, and lazy page-help loading for `AssistantService`.
extension AssistantService {
  private static let routeTemplates: [String] = {
    let urls = [
      Bundle.main.url(forResource: "site-agent-routes.generated", withExtension: "json", subdirectory: "Config"),
      Bundle.main.url(forResource: "site-agent-routes.generated", withExtension: "json"),
    ].compactMap { $0 }
    for url in urls {
      if let data = try? Data(contentsOf: url),
         let list = try? JSONDecoder().decode([String].self, from: data) {
        return list.sorted { lhs, rhs in
          let lw = lhs.contains("*") ? 1 : 0, rw = rhs.contains("*") ? 1 : 0
          if lw != rw { return lw < rw }
          return lhs.filter { $0 == ":" }.count < rhs.filter { $0 == ":" }.count
        }
      }
    }
    return []
  }()

  private static let helpPages: [(pattern: String, topic: String)] = [
    ("/calendar", "calendar"), ("/calendar/events/:id", "calendar"),
    ("/calendar/crews/:id", "calendar"), ("/calendar/places/:id", "calendar"),
    ("/calendar/bookables/:id", "calendar"), ("/comms/dashboard", "clients"),
    ("/comms/newsletter", "newsletters"), ("/comms/newsletter/campaigns/:id/content", "newsletterBuilder"),
    ("/comms/newsletter/forms/:id", "signupForms"), ("/comms/outreach", "outreach"),
    ("/channels/inbox/all", "mail"), ("/channels/inbox/mail/compose", "mail"),
    ("/channels/inbox/mail/:s/:a", "mail"), ("/channels/inbox/mail/:s/:a/compose", "mail"),
    ("/channels/inbox/mail/:s/:a/threads/:t", "mail"), ("/knowledge-base/tables", "tables"),
    ("/projects/:id/docs/tables", "tables"), ("/dev/deeptest", "deepTest"),
    ("/dev/deeptest/example", "securityProject"), ("/dev/deeptest/example/findings/:id", "securityFinding"),
    ("/projects/security/:id", "securityProject"), ("/projects/security/:id/findings/:f", "securityFinding"),
    ("/admin/agents/:id", "agent"), ("/admin/computers", "computers"),
    ("/admin/personal/computers", "computers"), ("/settings/computers", "computers"),
    ("/admin/models", "models"), ("/admin/phone-numbers", "numbers"),
    ("/admin/phone-numbers/new", "numbers"), ("/admin/phone-numbers/applications/:id", "numberApplication"),
    ("/admin/phone-numbers/:id", "numbers"), ("/admin/teams/:t/phone-numbers/:n", "teamNumber"),
    ("/admin/email-addresses", "emailAddresses"), ("/admin/email-addresses/new", "emailAddresses"),
    ("/admin/advanced/models", "modelPlan"), ("/admin/advanced/model-profiles", "modelProfiles"),
    ("/admin/advanced/skills", "platformSkills"), ("/admin/advanced/skills/:id", "platformSkills"),
    ("/admin/advanced/agent-templates", "templates"), ("/admin/advanced/agent-templates/:k", "templates"),
  ]

  func appendMessage(role: String, content: String) {
    lastMessageID += 1
    messages.append(ChatMsg(id: lastMessageID, role: role, content: content))
    if messages.count > 20 { messages = Array(messages.suffix(20)) }
  }

  func currentPagePayload() -> [String: Any]? {
    guard let entry = nav.state.activeVisit else { return nil }
    let pathname = ScreenBarRoutes.normalizePathname(entry.address)
    guard let template = Self.routeTemplate(for: pathname) else { return nil }
    let cap = Self.capabilityBundle()
    return [
      "epoch": epoch, "instanceId": instanceID, "routeTemplate": template,
      "title": "Nessie", "text": "", "tools": cap.tools,
      "capabilityFingerprint": cap.fingerprint, "capabilityStatus": "ready",
      "capabilities": cap.capabilities,
    ]
  }

  func ownerOf(_ entry: NavEntry) -> String? {
    let path = ScreenBarRoutes.normalizePathname(entry.address)
    if entry.presenter == .menu && !entry.missing, let slot = MenuSlot.of(path) { return slot.rawValue }
    if let own = ownerForKey?(entry.key) { return own }
    return path == "/channels" ? ownerForKey?(StackCoordinator.homeScreenKey) : nil
  }

  func hasHelpForFront() -> Bool {
    guard let entry = nav.state.activeVisit, let own = ownerOf(entry) else { return false }
    return helpFor(owner: own, address: entry.address) != nil
  }

  func publish() {
    var front: String?
    var offered: [String] = []
    var helpDict: [String: Any] = [:]
    if active {
      let state = nav.state
      front = state.activeVisit.flatMap(ownerOf)
      var seenOffered: Set<String> = []
      for tab in state.tabs {
        for entry in state.stack(for: tab.key) {
          if state.layout.besideList && ScreenBarRoutes.normalizePathname(entry.address) == "/channels"
              && entry != state.top { continue }
          guard let own = ownerOf(entry) else { continue }
          if enabled && Self.routeTemplate(for: ScreenBarRoutes.normalizePathname(entry.address)) != nil,
             seenOffered.insert(own).inserted {
            offered.append(own)
          }
          if let help = helpFor(owner: own, address: entry.address) {
            helpDict[own] = help.toAny()
          }
        }
      }
    }
    var dict: [String: Any] = [
      "session": sessionGen, "enabled": enabled, "canTeach": canTeach,
      "front": front ?? NSNull(), "offered": offered, "help": helpDict,
      "open": openView ?? NSNull(),
      "messages": messages.map { ["id": $0.id, "role": $0.role, "content": $0.content] },
      "busy": busy, "failure": failure ?? NSNull(), "candidate": candidate ?? NSNull(),
      "saving": saving, "saved": saved ?? NSNull(),
    ]
    let json = JSONStringify.object(dict)
    dict.removeAll()
    guard json != lastSentJSON else { return }
    lastSentJSON = json
    NessieChatHost.assistant(json)
  }

  private func helpFor(owner: String, address: String) -> JSONValue? {
    let topic: String?
    if let named = namedTopics[owner] {
      topic = named
    } else {
      let pathname = ScreenBarRoutes.normalizePathname(address)
      let tab = ScreenBarRoutes.queryItems(ScreenBarRoutes.queryOf(address))
        .first(where: { $0.name == "tab" })?.value
      let managesTeam = store.session?.me.isAdminOrOwner == true && store.session?.me.teamID.isEmpty == false
      topic = Self.topic(for: pathname, tab: tab, managesTeam: managesTeam)
    }
    guard let topic else { return nil }
    ensureHelpLoaded(locale: copy.currentLocale)
    return loadedHelpMap[topic]
  }

  private func ensureHelpLoaded(locale: String) {
    guard loadedHelpLocale != locale else { return }
    loadedHelpLocale = locale
    let urls = [
      Bundle.main.url(forResource: "\(locale).generated", withExtension: "json", subdirectory: "PageHelp"),
      Bundle.main.url(forResource: "en-GB.generated", withExtension: "json", subdirectory: "PageHelp"),
    ].compactMap { $0 }
    for url in urls {
      if let data = try? Data(contentsOf: url) {
        loadedHelpMap = JSONValue.decode(data).objectValue
        return
      }
    }
    loadedHelpMap = [:]
  }

  private static func topic(for pathname: String, tab: String?, managesTeam: Bool) -> String? {
    if pathname == "/admin/finance" || pathname == "/finance" || pathname.hasPrefix("/finance/") {
      return "finance"
    }
    guard let matched = helpPages.first(where: { matchTemplate($0.pattern, pathname: pathname) })?.topic else {
      return nil
    }
    if matched == "agent" && pathname.hasSuffix("/new") { return nil }
    if matched == "newsletters" && tab == "forms" { return "signupForms" }
    if matched == "emailAddresses" && !managesTeam { return "personalEmail" }
    if matched == "models" && tab == "audio" { return nil }
    return matched
  }

  private static func routeTemplate(for pathname: String) -> String? {
    routeTemplates.first(where: { matchTemplate($0, pathname: pathname) })
  }

  private static func matchTemplate(_ template: String, pathname: String) -> Bool {
    if template == pathname { return true }
    let tParts = template.split(separator: "/").map(String.init)
    let pParts = pathname.split(separator: "/").map(String.init)
    for (idx, seg) in tParts.enumerated() {
      if seg == "*" { return true }
      guard idx < pParts.count else { return false }
      if !seg.hasPrefix(":") && seg != pParts[idx] { return false }
    }
    return tParts.count == pParts.count
  }

  static func failureCode(_ error: Error) -> String {
    guard let api = error as? APIFailure else { return "connection" }
    if api.status == 401 { return "session" }
    if api.status == 429 { return "rate_limit" }
    return "service"
  }

  private static func capabilityBundle() -> (
    tools: [[String: Any]], capabilities: [[String: Any]], fingerprint: String
  ) {
    let tools: [[String: Any]] = [
      ["name": "help_show", "description": "Show this screen's written help or chat.",
       "inputSchema": ["type": "object", "properties": ["mode": ["enum": ["help", "chat"]]],
                       "required": [], "additionalProperties": false]],
      ["name": "page_back", "description": "Go back to the previous screen.",
       "inputSchema": ["type": "object", "properties": [:], "required": [], "additionalProperties": false]],
      ["name": "page_tool_execute", "description": "Run a capability by ref and fingerprint.",
       "inputSchema": ["type": "object", "required": ["ref", "capabilityFingerprint", "arguments"],
                       "additionalProperties": false,
                       "properties": [
                        "ref": ["type": "string", "minLength": 1, "maxLength": 80],
                        "capabilityFingerprint": ["type": "string", "pattern": "^[a-f0-9]{64}$"],
                        "arguments": ["type": "object"],
                       ]]],
    ]
    let caps: [[String: Any]] = [
      ["ref": "nessie_help", "name": "nessie_help", "description": "Look up Nessie guide instructions and pages.",
       "inputSchema": ["type": "object", "additionalProperties": false,
                       "properties": ["query": ["type": "string"], "language": ["type": "string"],
                                      "section": ["type": "string"]]],
       "annotations": ["readOnlyHint": true, "consequentialHint": false, "untrustedContentHint": true]],
      ["ref": "nessie_open_page", "name": "nessie_open_page", "description": "Open a Nessie page by path.",
       "inputSchema": ["type": "object", "additionalProperties": false, "required": ["page"],
                       "properties": ["page": ["type": "string", "maxLength": 400]]],
       "annotations": ["readOnlyHint": false, "consequentialHint": false, "untrustedContentHint": false]],
    ]
    let seed = JSONStringify.object([
      "version": 1, "status": "ready", "tools": tools, "native": caps, "controls": [],
    ])
    let digest = SHA256.hash(data: Data(seed.utf8)).map { String(format: "%02x", $0) }.joined()
    return (tools, caps, digest)
  }
}
