import Foundation

func adminText(_ key: String) -> String { key }

func tool(_ key: String, enabled: Bool, explicit: Bool = true) -> ChatValue {
  .object([
    "name": .string(key), "registryEntryId": .string(key), "access": .string(explicit ? "explicit" : "standard"),
    "enabled": .flag(enabled), "stale": .flag(explicit && !enabled),
  ])
}

func catalogue(mayGrant: Bool, renewed: Bool = false) -> AdminAgentToolCatalog {
  let builtIns = ChatValue.array([.object(["id": .string("web")])])
  var catalog = AdminAgentToolCatalog.shared(builtIns: builtIns, registry: .null, admin: mayGrant)
  let group = ChatValue.object(["tools": .array([
    tool("archive", enabled: renewed), tool("export", enabled: true), tool("read", enabled: false, explicit: false),
  ])])
  let team = ChatValue.object(["groups": .array([group]), "instanceId": .string("team")])
  catalog.add(crm: .object(["viewerCanGrant": .flag(mayGrant), "teams": .array([team])]))
  return catalog
}

let owner = catalogue(mayGrant: true)
let noWeb = ["web": false]
precondition(AdminAgentToolPolicy.forCreation(nil, [:]) == [:])
precondition(AdminAgentToolPolicy.forCreation(nil, noWeb) == nil)
precondition(AdminAgentToolPolicy.forCreation(owner, noWeb) == noWeb)
let raw = ["archive": true, "export": false, "read": true, "web": false]
let opened = owner.openingPolicy(raw)
let stale = owner.crmTools[0]
precondition(!AdminAgentToolPolicy.isOn(stale, opened))
precondition(AdminAgentToolPolicy.canMove(stale, opened))
precondition(AdminAgentToolPolicy.isOn(owner.crmTools[1], opened))
precondition(!AdminAgentToolPolicy.canMove(catalogue(mayGrant: false).crmTools[0], opened))
var changed = opened
changed["archive"] = true
precondition(AdminAgentToolPolicy.isOn(stale, changed))
precondition(AdminAgentToolPolicy.build(owner.ordinary, changed) == ["read": false, "web": false])
let reloaded = catalogue(mayGrant: true, renewed: true)
precondition(AdminAgentToolPolicy.isOn(reloaded.crmTools[0], reloaded.openingPolicy(raw)))

var retired = owner
retired.retireCrmTool(stale.key)
precondition(retired.crmTools.map(\.key) == ["export", "read"])
let section = retired.groups.first { $0.parts != nil }
precondition(section?.tools == retired.crmTools && section?.parts?.first?.tools == retired.crmTools)
retired.retireCrmTool("export")
retired.retireCrmTool("read")
precondition(retired.groups.flatMap(\.tools).map(\.key) == ["web"])

let selection = owner.review(selection: ["read"], toggles: [:], current: [:])
precondition(selection == ["web": false, "read": true])
precondition(owner.review(selection: [], toggles: [:], current: [:]) == ["web": false])
precondition(owner.review(selection: ["unknown"], toggles: [:], current: [:]).isEmpty)
precondition(owner.review(selection: ["read"], toggles: ["web": true], current: [:]) == ["read": true])
precondition(owner.review(selection: nil, toggles: ["archive": true, "export": false], current: [:]).isEmpty)
precondition(owner.review(selection: nil, toggles: selection, current: selection).isEmpty)
