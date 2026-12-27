import NessieUI
import SwiftUI

/// A project's reviews. `/projects/security/:projectId` and `/projects/:projectId/architecture` are this one
/// page; in a security project, a member whose identity is not verified sees why it is closed to them.
struct ProjectReviewPage: View {
  let api: ChatAPI
  let projectID: String
  /// Which of the two the address is for; a project of the other kind opens at its own.
  let security: Bool
  let navigate: (String) -> Void
  let redirect: (String) -> Void

  @StateObject private var store: ReviewStore
  @StateObject private var members: ProjectWriter
  @State private var state: ReviewViewState
  @State private var starting = false
  @State private var editingRepository = false
  @State private var managing = false
  @State private var importing = false
  @State private var chosen: [ReviewFinding] = []
  /// The track somebody asked to stop, kept while the question is on screen.
  @State private var stopping = ""
  @State private var confirmingStop = false
  /// A sheet that is saving is not dismissed.
  @State private var saving = false

  init(
    api: ChatAPI, projectID: String, security: Bool, query: [String: String],
    navigate: @escaping (String) -> Void, redirect: @escaping (String) -> Void
  ) {
    self.api = api
    self.projectID = projectID
    self.security = security
    self.navigate = navigate
    self.redirect = redirect
    _store = StateObject(wrappedValue: ReviewStore(api: api, projectID: projectID, security: security))
    _members = StateObject(wrappedValue: ProjectWriter(api: api, projectID: projectID))
    _state = State(initialValue: ReviewViewState(query: query))
  }

  private var screen: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      if !security { ProjectSectionTabs(projectID: projectID, active: .architecture, navigate: navigate) }
      content
    }
    .modifier(ReviewBar(listing: deciding, bar: bar))
    .navigationTitle(security ? deepText("title") : projectsText("navigation.tileLabels.architecture"))
  }

  private var sheets: some View {
    screen
      .nessieSheet(startTitle, isPresented: held($starting), size: .large) { startSheet }
      .nessieSheet(deepText("repository.editTitle"), isPresented: held($editingRepository), size: .large) {
        repositorySheet
      }
      .nessieSheet(deepText("access.people.title"), isPresented: $managing, size: .large) {
        SecurityMembers(writer: members, path: store.path, members: store.detail?["members"].items ?? [])
      }
      .nessieSheet(
        projectsCount("deepTest.import.title", chosen.count), isPresented: held($importing), size: .large
      ) { importSheet }
  }

  private var questions: some View {
    sheets.nessieConfirm(
      stopTitle, isPresented: $confirmingStop, message: deepText("tracks.stop.text"),
      confirmTitle: deepText("tracks.control.cancel"), cancelTitle: projectsText("common.cancel")
    ) {
      let track = stopping
      Task { await store.control("cancel", track: track) }
    }
  }

  var body: some View {
    questions
      .nessieToast($store.toast)
      .nessieToast($members.toast)
      .task(id: "\(state.reviewID)#\(store.revision)") { await store.watch(reviewID: state.reviewID) }
      .onChange(of: misplaced) { _, misplaced in
        if misplaced { redirect(ProjectsRoute.review(projectID, security: !security)) }
      }
      .onChange(of: members.revision) { _, _ in store.changed() }
      // The page is read again once the tickets have been made.
      .onChange(of: importing) { _, open in if !open { store.changed() } }
  }

  private var misplaced: Bool {
    guard let detail = store.detail else { return false }
    return detail["project"]["security"].yes != security
  }

  @ViewBuilder private var content: some View {
    NessieLoadState(store.phase, skeleton: .detail, retry: { store.changed() }, content: { read in
      if let detail = read.detail {
        if detail["project"]["security"].yes == security { review(detail) }
      } else if let access = read.access {
        SecurityGate(access: access, projectID: projectID, navigate: navigate)
      }
    })
    // A review that cannot be read, from an old link say, still leaves the project's latest one.
    if case .failed = store.phase, !state.reviewID.isEmpty {
      NessieButton(deepText("reviews.showLatest"), fullWidth: true) { state = ReviewViewState() }
        .nessiePageMargin()
    }
  }

  @ViewBuilder private func review(_ detail: ChatValue) -> some View {
    let project = detail["project"]
    let latest = project["review"]
    let live = ReviewLive(
      store: store, busy: store.busy, start: { starting = true }, fixAccess: { editingRepository = true },
      stop: { track in
        stopping = track
        confirmingStop = true
      },
      openBoard: { navigate(ProjectsRoute.project(projectID, tab: "board")) })
    SecurityReview(detail: detail, state: $state, live: live) {
      navigate(ProjectsRoute.reviewFinding(projectID, $0, security: security))
    }
    // The first review is started from the page itself, which says what it does.
    if project["canEdit"].yes && latest != .null && !["running", "preparing"].contains(latest["state"].text) {
      NessieButton(deepText("review.again"), fullWidth: true) { starting = true }.nessiePageMargin()
    }
    if security {
      NessieSection {
        NessieListRow(
          projectsText("boardView.members", ["count": String(detail["memberCount"].count)]),
          leading: .icon(.users), accessory: .chevron
        ) { managing = true }
      }
    }
  }

  private var deciding: ReviewListing? {
    guard state.tab == "findings", !misplaced, let detail = store.detail, detail["project"]["canEdit"].yes else {
      return nil
    }
    let findings = detail["findings"].items.map(ReviewFinding.init)
    let listing = ReviewListing(findings, state: state, canDecide: true)
    return listing.showsDecisionBar ? listing : nil
  }

  private func bar(_ listing: ReviewListing) -> ReviewDecisionBar {
    ReviewDecisionBar(
      listing: listing, busy: store.busy, clear: { state.ticked = [] },
      ignore: { findings, ignored in Task { await store.setIgnored(findings.map(\.id), ignored) } },
      createTickets: { findings in
        chosen = findings
        importing = true
      })
  }

  private func held(_ shown: Binding<Bool>) -> Binding<Bool> {
    Binding(get: { shown.wrappedValue }, set: { if $0 || !saving { shown.wrappedValue = $0 } })
  }

  private var startTitle: String {
    deepText(
      security ? "review.launchTitle" : "architecture.launchTitle",
      ["project": store.detail?["project"]["name"].text ?? ""])
  }

  private var stopTitle: String {
    let several = (store.detail?["project"]["review"]["parts"].items.count ?? 0) > 1
    return several
      ? deepText("tracks.stop.trackTitle", ["track": reviewTrackName(stopping)])
      : deepText("tracks.stop.title")
  }

  @ViewBuilder private var startSheet: some View {
    if let project = store.detail?["project"] {
      ReviewStartSheet(
        store: store, project: project, busy: $saving,
        keepPrivate: {
          starting = false
          navigate("/dev/deeptest")
        }
      ) {
        starting = false
        state = ReviewViewState()
        store.changed()
      }
    }
  }

  @ViewBuilder private var repositorySheet: some View {
    if let project = store.detail?["project"] {
      ReviewRepositorySheet(store: store, project: project, busy: $saving) { editingRepository = false }
    }
  }

  private var importSheet: some View {
    ReviewImportSheet(
      store: store, findings: chosen, busy: $saving, close: { importing = false },
      openBoard: { path in
        importing = false
        navigate(path)
      })
  }

  @MainActor private func reload() async {
    await store.read(reviewID: state.reviewID)
  }
}

/// The decision bar, only while there is something to decide.
private struct ReviewBar: ViewModifier {
  let listing: ReviewListing?
  let bar: (ReviewListing) -> ReviewDecisionBar

  func body(content: Content) -> some View {
    if let listing {
      content.nessieBottomBar { bar(listing) }
    } else {
      content
    }
  }
}
