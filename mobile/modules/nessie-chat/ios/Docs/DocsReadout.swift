import Foundation

/// The sentences that say who can see something a person does not hand out themselves.
struct DocsReadout {
  let headline: String
  let body: String

  init(access: ChatValue, projectName: String, names: DocsNames) {
    switch access["mode"].text {
    case "project":
      headline = docsText("access.projectHeadline", ["projectName": access["projectName"].text])
      body = docsText("access.projectMembers")
    case "space":
      (headline, body) = DocsReadout.space(access, projectName: projectName)
    case "agent":
      headline = docsText("access.agent", ["agentName": access["agentName"].text])
      let added = access["memberUserCount"].count
      body = added > 0 ? docsCount("access.directPeople", added) : docsText("access.nobodyDirect")
    case "shared_to_me":
      let sharer = ["sharerName": names.name("user", access["sharedByUserId"].text)]
      let edits = access["access"].text == "edit"
      headline = docsText(edits ? "access.sharedEditHeadline" : "access.sharedViewHeadline", sharer)
      body = docsText(edits ? "access.sharedEditBody" : "access.sharedViewBody", sharer)
    default:
      headline = docsText("access.defaultHeadline")
      body = docsText("access.defaultBody")
    }
  }

  private static func space(_ access: ChatValue, projectName: String) -> (String, String) {
    let visibility = access["visibility"].text
    let name = ["spaceName": access["spaceName"].text]
    let headline: String
    switch visibility {
    case "organization": headline = docsText("access.organization")
    case "project": headline = docsText("access.project", ["projectName": projectName])
    case "team": headline = docsText("access.team")
    case "channel": headline = docsText("access.channel")
    default: headline = docsText("access.private", name)
    }
    var lines: [String] = []
    if visibility == "team" || visibility == "channel" {
      lines.append(docsText("access.plusPeople", name))
    } else if visibility != "private" {
      lines.append(docsText("access.inFolder", name))
    }
    if access["writeRestricted"].yes { lines.append(docsText("access.restricted")) }
    let added = [
      access["memberUserCount"].count > 0 ? docsCount("access.people", access["memberUserCount"].count) : nil,
      access["memberAgentCount"].count > 0 ? docsCount("access.agents", access["memberAgentCount"].count) : nil
    ]
    let direct = docsDetails(added[0], added[1])
    lines.append(direct.isEmpty ? docsText("access.nobodyDirect") : direct)
    return (headline, lines.joined(separator: " "))
  }
}
