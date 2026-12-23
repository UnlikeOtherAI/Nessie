import NessieUI
import SwiftUI

/// What a parent may read of a child's chats with helpers (`…/supervision/conversations`).
enum FamilySupervision {
  static func conversations(_ api: ChatAPI, userID: String) async throws -> ChatValue {
    try await api.get(
      "/api/v1/identity/people/" + ClientsLink.segment(userID) + "/supervision/conversations")
  }

  static func newest(_ chats: [ChatValue]) -> ChatValue? {
    chats.max { $0["lastMessageAt"].text < $1["lastMessageAt"].text }
  }

  /// Who a chat is with, as its row says it.
  static func helpers(_ chat: ChatValue) -> String {
    familyList(chat["agents"].items.map { $0["name"].text }.filter { !$0.isEmpty })
  }

  /// "Today, 16:20", "Yesterday", "3 Dec".
  static func when(_ instant: String) -> String {
    guard let moment = FamilyDay.instant(instant) else { return "" }
    return moment.formatted(.relative(presentation: .named).locale(chatLocale()))
  }
}

/// `/family/parents` — a parent's own corner: each child with how their chats with helpers
/// stand, and the ways to the family's people and its plan.
struct FamilyParentsPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  private struct Child: Identifiable {
    let member: FamilyMember
    let line: String
    let unchecked: Bool
    var id: String { member.id }
  }

  private struct Loaded {
    let roster: FamilyRoster
    let children: [Child]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        Text(familyText("parents.subtitle")).nessieText(.label, .inkMuted).nessiePageMargin()
        NessieSection(familyText("parents.children.title"), footer: familyText("parents.children.told")) {
          if loaded.children.isEmpty {
            Text(familyText("parents.children.empty")).nessieText(.body, .inkMuted).nessiePageMargin()
          }
          ForEach(loaded.children) { child in
            NessieListRow(
              child.member.name, subtitle: child.line, meta: child.member.age, leading: .avatar(child.member.avatar),
              accessory: child.unchecked
                ? .pill(familyText("parents.children.unchecked"), tone: .warning) : .chevron
            ) { navigate(FamilyRoute.child(child.member.userID)) }
          }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("family.parents.children")
        NessieSection {
          NessieListRow(
            familyText("parents.links.people"),
            subtitle: familyText("parents.links.peopleHint", [
              "adults": familyCount("parents.links.adults", loaded.roster.adults.count),
              "children": familyCount("parents.links.children", loaded.roster.children.count)
            ]),
            leading: .icon(.users, tone: .accent), accessory: .chevron
          ) { navigate(FamilyRoute.people) }
          NessieListRow(
            familyText("parents.links.plan"), subtitle: familyText("parents.links.planHint"),
            leading: .icon(.credits, tone: .accent), accessory: .chevron
          ) { navigate(FamilyRoute.plan) }
        }
      })
    })
    .navigationTitle(familyText("parents.title"))
    .task(id: revision) { await load() }
  }

  @MainActor private func load() async {
    do {
      let roster = try await FamilyRoster.load(api)
      var children: [Child] = []
      for member in roster.children {
        let chats = member.userID.isEmpty
          ? [] : (try? await FamilySupervision.conversations(api, userID: member.userID))?["items"].items ?? []
        let newest = FamilySupervision.newest(chats)
        let line = newest.map {
          familyText("parents.children.newest", [
            "helpers": FamilySupervision.helpers($0), "when": FamilySupervision.when($0["lastMessageAt"].text)
          ])
        } ?? familyText("parents.children.noChats")
        children.append(Child(member: member, line: line, unchecked: chats.contains { $0["unchecked"].yes }))
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(roster: roster, children: children))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("parents.error"))
    }
  }
}

/// `/family/parents/plan` — the family's plan as the billing authority states it: what is owed
/// so far and the credits left, each in the words and amounts that authority wrote. Nessie
/// keeps no commercial state and writes no price here, and nothing is bought inside the app.
struct FamilyPlanPage: View {
  let api: ChatAPI

  private struct Loaded {
    /// Nil when this parent is not the one who looks after payments.
    let overview: ChatValue?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { loaded in
        Text(familyText("parents.plan.subtitle")).nessieText(.label, .inkMuted).nessiePageMargin()
        if let overview = loaded.overview {
          section(overview["sections"]["accrued_bill"], title: familyText("app.plan.bill")) { bill in
            ForEach(bill["totals"].items, id: \.self) { total in
              Text(total["total_due"]["display"].text).nessieText(.display, .ink).nessiePageMargin()
            }
            ForEach(bill["lines"].items, id: \.id) { line in
              NessieValueRow(line["label"].text, value: line["amount"]["display"].text)
            }
          }
          section(overview["sections"]["credits"], title: familyText("app.plan.credits")) { credits in
            Text(credits["spendable_balance"]["display"].text).nessieText(.display, .ink).nessiePageMargin()
          }
          NessieNotice(familyText("app.plan.elsewhere"), tone: .info).nessiePageMargin()
          Text(familyText("parents.plan.parentsOnly")).nessieText(.footnote, .inkMuted).nessiePageMargin()
        } else {
          NessieNotice(familyText("parents.plan.managerOnly"), tone: .info).nessiePageMargin()
        }
      })
    })
    .navigationTitle(familyText("parents.plan.title"))
    .task(id: revision) { await load() }
  }

  /// One part of the overview: its figures when the authority confirmed them, its own message
  /// either way.
  @ViewBuilder private func section<Content: View>(
    _ section: ChatValue, title: String, @ViewBuilder content: (ChatValue) -> Content
  ) -> some View {
    NessieSection(title, footer: section["message"].text.isEmpty ? nil : section["message"].text) {
      if section["data"].isNull {
        Text(familyText("parents.plan.unavailable")).nessieText(.body, .inkMuted).nessiePageMargin()
      } else {
        content(section["data"])
      }
    }
  }

  @MainActor private func load() async {
    do {
      let billing = "/api/v1/billing-platform/billing/"
      let capability = try await api.get(billing + "capability")
      var overview: ChatValue?
      if capability["canManageBilling"].yes {
        let language = chatLocale().language.languageCode?.identifier ?? "en"
        overview = try await api.get(billing + "overview?locale=" + language)
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(overview: overview))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("parents.plan.unavailable"))
    }
  }
}
