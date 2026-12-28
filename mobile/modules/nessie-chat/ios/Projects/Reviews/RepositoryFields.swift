import NessieUI
import OSLog
import SwiftUI

/// Where the code is and how DeepTest may read it. Every host works the same way: an address, and a token
/// that can read that one repository.
struct RepositoryFields: View {
  @Binding var draft: RepositoryDraft

  var body: some View {
    NessieSection(deepText("new.repository.host")) {
      ForEach(["github", "gitlab", "git"], id: \.self) { each in
        NessieChoiceRow(
          deepText("host." + each), detail: deepText("new.repository." + each + "Text"), isSelected: draft.host == each
        ) { draft.host = each }
      }
    }
    field("address", required: true, help: deepText("new.repository.addressHelp"), text: $draft.address)
    field("token", required: draft.tokenNeeded, help: tokenHelp, text: $draft.token, secure: true)
    field("branch", required: true, help: nil, text: $draft.branch)
  }

  private var tokenHelp: String {
    let note = draft.tokenKept
      ? deepText("repository.tokenKept")
      : draft.tokenNeeded ? "" : deepText("repository.tokenOptional")
    return [note, deepText("new.repository.tokenHelp")].filter { !$0.isEmpty }.joined(separator: " ")
  }

  private func field(
    _ key: String, required: Bool, help: String?, text: Binding<String>, secure: Bool = false
  ) -> some View {
    let label = deepText("new.repository." + key)
    return NessieFormField(label, isRequired: required, help: help) {
      NessieTextField(label, text: text, isSecure: secure)
        .secretOnScreen(secure && !text.wrappedValue.isEmpty)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    .nessiePageMargin()
  }
}

/// Changing the repository a project has reviewed, or giving DeepTest a token that works again: a review that
/// stopped because its access was refused carries on by itself once this is saved.
struct ReviewRepositorySheet: View {
  let store: ReviewStore
  @Binding var busy: Bool
  let done: () -> Void

  @State private var draft: RepositoryDraft
  @State private var failure = ""

  init(store: ReviewStore, project: ChatValue, busy: Binding<Bool>, done: @escaping () -> Void) {
    self.store = store
    self._busy = busy
    self.done = done
    _draft = State(initialValue: RepositoryDraft(current: project["repository"], security: project["security"].yes))
  }

  var body: some View {
    Text(deepText("repository.editText")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    RepositoryFields(draft: $draft)
    if draft.another {
      NessieSection {
        NessieChoiceRow(deepText("repository.allowed"), kind: .multiple, isSelected: draft.allowed) {
          draft.allowed.toggle()
        }
      }
    }
    if !failure.isEmpty { NessieNotice(failure, tone: .danger).nessiePageMargin() }
    NessieButton(deepText("repository.save"), variant: .primary, fullWidth: true, isLoading: busy) {
      Task { await save() }
    }
    .disabled(!draft.ready)
    .nessiePageMargin()
    .interactiveDismissDisabled(busy)
  }

  @MainActor private func save() async {
    guard draft.ready, !busy else { return }
    busy = true
    failure = ""
    defer { busy = false }
    do {
      _ = try await store.api.get(store.path + "/repository", "PUT", draft.input)
      store.changed()
      done()
    } catch {
      ProjectWriter.log.notice("A repository was not saved: \(error.localizedDescription, privacy: .public)")
      failure = (error as? ChatFailure)?.message ?? deepText("repository.saveFailed")
    }
  }
}
