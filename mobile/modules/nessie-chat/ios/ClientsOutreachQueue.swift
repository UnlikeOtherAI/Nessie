import NessieUI
import SwiftUI

let reachViews = ["to_review", "scheduled", "with_agent", "sent", "skipped"]

func reachCriteria(_ parameters: [String: String]) -> [String: String] {
  var result = parameters.filter {
    ["request", "conversationId", "contactId", "lifecycle"].contains($0.key) && !$0.value.isEmpty
  }
  let unsent = parameters["unsent"] == "true"
  if unsent { result["unsent"] = "true"; result.removeValue(forKey: "lifecycle") }
  if parameters["mine"] == "true" { result["mine"] = "true" }
  if let view = parameters["view"], reachViews.contains(view), !(view == "skipped" && result["lifecycle"] != nil),
    !unsent || reachViews.prefix(3).contains(view) {
    result["view"] = view
    if view == "sent" { result["delivery"] = parameters["delivery"] }
  } else if !unsent && result["lifecycle"] == nil { result["view"] = "to_review" }
  return result
}

struct ReachQueue: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let parameters: [String: String]
  let navigate: (String) -> Void
  @State private var filtersOpen = false
  @State private var confirmSendAll = false
  @State private var confirmedItems: [(id: String, revision: Int)] = []
  @State private var sendAllBusy = false
  @State private var rowBusyId = ""
  @State private var notice = ""
  @State private var noticeIsError = false

  private var store: ReachOutboxQueueStore { ReachOutboxSession.scoped(api).queue }
  var criteria: [String: String] { reachCriteria(parameters) }
  var view: String { criteria["view"] ?? "" }
  private var showSendAll: Bool { view == "to_review" || view == "scheduled" }
  private func saved(_ row: ChatValue) -> Bool {
    !ReachOutboxSession.scoped(api).hasUnsavedEdit(row.id)
  }
  private var sendable: [(id: String, revision: Int)] {
    guard store.matches(criteria) else { return [] }
    return store.rows.filter { saved($0) && reachOutboxCanQuickSend($0) }.prefix(500)
      .map { (id: $0.id, revision: $0["revision"].count) }
  }
  private var activeFilterCount: Int { reachOutboxActiveFilterCount(criteria) }
  private var liveInterval: Int { store.rows.contains { $0["status"].text == "sending" } ? 4 : 30 }

  var requests: [String: String] {
    var options: [String: String] = [:]
    if store.matches(criteria) {
      for row in store.summary["requests"].items { options[row.id] = row.label }
      for row in store.rows where row["requestId"] != .null {
        options[row["requestId"].text] = row["requestTitle"].text
      }
    }
    if let id = criteria["request"], options[id] == nil { options[id] = reachText("b.menu.requests") }
    return options
  }

  func filter(_ key: String, _ value: String) {
    var next = criteria
    next[key] = value.isEmpty ? nil : value
    if key == "view" && value != "sent" { next["delivery"] = nil }
    navigate(reachURL(reachBox, next))
  }

  var body: some View {
    let matched = store.matches(criteria)
    let batch = sendable
    VStack(spacing: NessieSpace.s0) {
      ReachOutboxCategoryBar(criteria: criteria, counts: store.summary["counts"]) { nextView in
        filter("view", nextView)
      }
      if !notice.isEmpty {
        NessieNotice(notice, tone: noticeIsError ? .danger : .success)
          .padding(.horizontal, NessieSpace.s16)
          .padding(.top, NessieSpace.s8)
      }
      ReachScopeChips(
        criteria: criteria, summary: store.summary, requests: requests,
        clear: { filter($0, "") })
      NessieList(style: .plain) {
        if matched && !store.error.isEmpty {
          NessieListSection {
            NessieErrorState(store.error) { Task { await store.load(api, criteria: criteria) } }
          }
        } else if !matched || !store.loaded {
          NessieListSection {
            HStack { Spacer(); NessieSpinner(); Spacer() }.padding(.vertical, NessieSpace.s24)
          }
        } else if store.rows.isEmpty {
          NessieListSection {
            ReachQueueEmpty(
              api: api, criteria: criteria, counts: store.summary["counts"],
              openStage: { filter("lifecycle", $0) },
              openQueue: { navigate(reachURL(reachBox, view.isEmpty ? [:] : ["view": view])) })
          }
        } else {
          NessieListSection {
            ForEach(store.rows, id: \.id) { row in
              ReachOutboxRow(row: row) {
                ReachOutboxSession.scoped(api).remember(store.rows.map(\.id), criteria: criteria)
                navigate(reachURL(reachBox + "/" + row.id, criteria))
              }
              .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if saved(row) && reachOutboxCanQuickSend(row) {
                  Button {
                    quickSend(row)
                  } label: {
                    Label(reachText("b.actions.sendQuick"), systemImage: "paperplane.fill")
                  }
                  .tint(palette.conversationTheme.content.accent)
                  .disabled(rowBusyId == row.id)
                }
                if saved(row) && reachOutboxCanQuickSkip(row) {
                  Button(role: .destructive) {
                    quickSkip(row)
                  } label: {
                    Label(reachText("b.actions.skip"), systemImage: "xmark")
                  }
                  .disabled(rowBusyId == row.id)
                }
              }
            }
          }
        }
        if matched && store.truncated && store.cursor.isEmpty {
          NessieListSection {
            Text(reachText("b.queue.truncated")).font(.footnote).foregroundStyle(.secondary)
          }
        }
        if matched && !store.cursor.isEmpty {
          NessieListSection {
            NessieLoadMore(store.busy ? .loading : .more, title: reachText("b.queue.more")) {
              Task { await store.load(api, criteria: criteria, more: true) }
            }
          }
        }
      }
      .refreshable { await store.load(api, criteria: criteria) }
    }
    .nessieAppearance(palette)
    .navigationTitle(reachText("b.title"))
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        if showSendAll {
          Button {
            confirmedItems = batch
            confirmSendAll = true
          } label: {
            ReachOutboxDoublePaperplane()
              .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
              .contentShape(Rectangle())
          }
          .buttonStyle(.nessieFade)
          .nessieScope(.bar)
          .disabled(sendAllBusy || batch.isEmpty)
          .opacity(sendAllBusy || batch.isEmpty ? NessieOpacity.disabled : 1)
          .accessibilityLabel(reachText("b.sendAll.action"))
          .transition(.scale.combined(with: .opacity))
        }
        NessieIconButton(
          .filter,
          label: reachText("b.filters.open"),
          badge: activeFilterCount > 0 ? activeFilterCount : nil
        ) {
          filtersOpen = true
        }
        .nessieScope(.bar)
      }
      .reachPlainBarItem()
    }
    .animation(.nessie(), value: showSendAll)
    .nessieSheet(reachText("b.filters.title"), isPresented: $filtersOpen) {
      filterSheetContent
    }
    .nessieConfirm(
      reachText("b.sendAll.confirmTitle", ["count": "\(confirmedItems.count)"]),
      isPresented: $confirmSendAll,
      message: reachText("b.sendAll.confirmBody", ["count": "\(confirmedItems.count)"]),
      confirmTitle: reachText("b.sendAll.confirm"),
      cancelTitle: reachText("r.actions.cancel"),
      destructive: false
    ) {
      performSendAll()
    }
    .task(id: reachURL(reachBox, criteria)) {
      let alreadyLoaded = store.matches(criteria)
      await store.load(api, criteria: criteria, silent: alreadyLoaded)
    }
    .modifier(ClientsInboxLive(api: api, key: reachURL(reachBox, criteria), interval: liveInterval) {
      await store.load(api, criteria: criteria, silent: true)
    })
  }

  @ViewBuilder private var filterSheetContent: some View {
    NessieSection(style: .grouped) {
      NessieSwitchRow(
        reachText("mine"),
        isOn: Binding(get: { criteria["mine"] == "true" }, set: { filter("mine", $0 ? "true" : "") })
      )
      if !requests.isEmpty {
        Picker(reachText("b.menu.requests"), selection: Binding(
          get: { criteria["request"] ?? "" },
          set: { filter("request", $0) }
        )) {
          Text(reachText("r.recipients.filters.all")).tag("")
          ForEach(requests.keys.sorted(), id: \.self) { Text(requests[$0] ?? "").tag($0) }
        }
        .padding(.horizontal, NessieSpace.s16)
        .padding(.vertical, NessieSpace.s8)
      }
      if let stage = criteria["lifecycle"] {
        let label = store.summary["lifecycle"].items.first { $0["key"].text == stage }?["label"].text ?? stage
        NessieValueRow(reachText("b.sales.title"), value: label)
      }
      if view == "sent" {
        Picker(reachText("b.tracking.outcome"), selection: Binding(
          get: { criteria["delivery"] ?? "" },
          set: { filter("delivery", $0) }
        )) {
          Text(reachText("r.recipients.filters.all")).tag("")
          ForEach([
            "bounced", "sent", "failed_address", "failed_temporary", "failed_full", "failed_policy", "failed",
            "delayed", "delivered", "relayed", "expanded", "delivery_unknown", "loaded", "pending", "off"
          ], id: \.self) { key in
            Text(reachText("b.tracking." + (
              key == "bounced" ? "emailBounced" : key == "loaded" ? "imageLoaded" : key
            ))).tag(key)
          }
        }
        .padding(.horizontal, NessieSpace.s16)
        .padding(.vertical, NessieSpace.s8)
      }
    }
    if activeFilterCount > 0 {
      NessieButton(reachText("b.filters.clear"), variant: .secondary) {
        var cleared: [String: String] = [:]
        if let currentView = criteria["view"] { cleared["view"] = currentView }
        if criteria["unsent"] == "true" { cleared["unsent"] = "true" }
        navigate(reachURL(reachBox, cleared))
        filtersOpen = false
      }
      .nessiePageMargin()
    }
  }

  private func quickSkip(_ row: ChatValue) {
    guard rowBusyId.isEmpty, saved(row), reachOutboxCanQuickSkip(row) else { return }
    let grant = ClientsGrant(api)
    rowBusyId = row.id
    notice = ""
    Task {
      defer { rowBusyId = "" }
      do {
        let result = try await api.get(
          "/api/v1/comms/outbox/items/" + row.id + "/skip", "POST",
          ["expectedRevision": row["revision"].count]
        )
        guard ClientsGrant(api) == grant, api.isActive else { return }
        store.applyUpdatedItem(result, criteria: criteria)
        await store.load(api, criteria: criteria, silent: true)
      } catch {
        guard ClientsGrant(api) == grant else { return }
        noticeIsError = true
        notice = reachOutboxRefusal(error)
        await store.load(api, criteria: criteria, silent: true)
      }
    }
  }

  private func quickSend(_ row: ChatValue) {
    guard rowBusyId.isEmpty, saved(row), reachOutboxCanQuickSend(row) else { return }
    let grant = ClientsGrant(api)
    rowBusyId = row.id
    notice = ""
    Task {
      defer { rowBusyId = "" }
      do {
        let payload = ReachOutboxEdit.payload(row["message"].reachObject)
        let result = try await api.get(
          "/api/v1/comms/outbox/items/" + row.id + "/send", "POST",
          ["expectedRevision": row["revision"].count, "message": payload]
        )
        guard ClientsGrant(api) == grant, api.isActive else { return }
        store.applyUpdatedItem(result, criteria: criteria)
        await store.load(api, criteria: criteria, silent: true)
      } catch {
        guard ClientsGrant(api) == grant else { return }
        noticeIsError = true
        notice = reachOutboxRefusal(error)
        await store.load(api, criteria: criteria, silent: true)
      }
    }
  }

  private func performSendAll() {
    guard !sendAllBusy, showSendAll, !confirmedItems.isEmpty else { return }
    let confirmed = confirmedItems
    let grant = ClientsGrant(api)
    sendAllBusy = true
    notice = ""
    Task {
      defer { sendAllBusy = false }
      do {
        var input: [String: Any] = ["view": view]
        input["confirmed"] = confirmed.map { ["id": $0.id, "expectedRevision": $0.revision] as [String: Any] }
        if criteria["mine"] == "true" { input["mine"] = true }
        if let req = criteria["request"], !req.isEmpty { input["request"] = req }
        if let lifecycle = criteria["lifecycle"], !lifecycle.isEmpty { input["lifecycle"] = lifecycle }
        if criteria["unsent"] == "true" { input["unsent"] = true }
        let result = try await api.get("/api/v1/comms/outbox/send-all", "POST", input)
        guard ClientsGrant(api) == grant, api.isActive else { return }
        let queued = result["queued"].count
        let skipped = result["skipped"].count
        noticeIsError = false
        if queued > 0 {
          notice = skipped > 0
            ? reachText("b.sendAll.startedWithSkipped", ["queued": "\(queued)", "skipped": "\(skipped)"])
            : reachText("b.sendAll.started", ["count": "\(queued)"])
        } else {
          notice = reachText("b.sendAll.noneQueued")
        }
        await store.load(api, criteria: criteria, silent: true)
      } catch {
        guard ClientsGrant(api) == grant else { return }
        noticeIsError = true
        notice = reachOutboxRefusal(error)
      }
    }
  }
}
