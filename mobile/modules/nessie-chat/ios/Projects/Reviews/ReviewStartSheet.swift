import NessieUI
import OSLog
import SwiftUI

/// Starting a review. A project's first one also asks where the code is, and every later one shows that
/// repository with a way to change it. Which tracks run is a choice only in a security project: an ordinary
/// one has its architecture reviewed and nothing else.
struct ReviewStartSheet: View {
  let store: ReviewStore
  let project: ChatValue
  @Binding var busy: Bool
  /// Opens the security projects, whose reviews only their members see.
  let keepPrivate: () -> Void
  let done: () -> Void

  @State private var scope: ReviewScope
  @State private var draft: RepositoryDraft
  @State private var choosing: Bool
  @State private var inference = "external"
  @State private var failure = ""

  init(
    store: ReviewStore, project: ChatValue, busy: Binding<Bool>, keepPrivate: @escaping () -> Void,
    done: @escaping () -> Void
  ) {
    self.store = store
    self.project = project
    self._busy = busy
    self.keepPrivate = keepPrivate
    self.done = done
    _scope = State(initialValue: ReviewScope(project: project))
    _draft = State(initialValue: RepositoryDraft(current: project["repository"], security: project["security"].yes))
    _choosing = State(initialValue: project["repository"] == .null)
  }

  private var security: Bool { project["security"].yes }
  private var ready: Bool { scope.ready && (!choosing || draft.ready) }

  var body: some View {
    repository
    if security {
      ReviewTrackPicker(scope: $scope)
    }
    // The first review reads everything: there is no earlier one that changes could be counted from.
    if security || project["review"] != .null {
      ReviewScopePicker(scope: $scope)
    }
    ReviewInferenceChoice(api: store.api, chosen: $inference)
    if !security {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        Text(deepText("architecture.seen")).nessieText(.caption, .inkSubtle)
        NessieLink(deepText("architecture.private"), action: keepPrivate).disabled(busy)
      }
      .nessiePageMargin()
    }
    Text(deepText("review.takes")).nessieText(.caption, .inkSubtle).nessiePageMargin()
    if !failure.isEmpty { NessieNotice(failure, tone: .danger).nessiePageMargin() }
    NessieButton(
      security ? projectsCount("deepTest.review.launchAction", scope.tracks.count) : deepText("review.start"),
      variant: .primary, fullWidth: true, isLoading: busy
    ) { Task { await start() } }
      .disabled(!ready)
      .nessiePageMargin()
      .interactiveDismissDisabled(busy)
  }

  @ViewBuilder private var repository: some View {
    if choosing {
      NessieSectionHeader(deepText("repository.title"))
      RepositoryFields(draft: $draft)
      if draft.another {
        NessieSection {
          NessieChoiceRow(deepText("repository.allowed"), kind: .multiple, isSelected: draft.allowed) {
            draft.allowed.toggle()
          }
        }
      }
    } else {
      let current = project["repository"]
      NessieSection(deepText("repository.title")) {
        NessieListRow(
          current["label"].text,
          subtitle: projectsDetails(deepText("host." + current["host"].text), current["branch"].text),
          leading: .icon(.code))
      }
      NessieButtonRow {
        NessieButton(deepText("repository.change"), size: .compact) { choosing = true }.disabled(busy)
      }
      .nessiePageMargin()
    }
  }

  @MainActor private func start() async {
    guard ready, !busy else { return }
    busy = true
    failure = ""
    defer { busy = false }
    var body = scope.request(security: security)
    body["inference"] = inference
    if choosing { body["repository"] = draft.input }
    do {
      _ = try await store.api.get(store.path + "/reviews", "POST", body)
      done()
    } catch {
      ProjectWriter.log.notice("A review was not started: \(error.localizedDescription, privacy: .public)")
      failure = (error as? ChatFailure)?.message ?? deepText("review.startFailed")
    }
  }
}
