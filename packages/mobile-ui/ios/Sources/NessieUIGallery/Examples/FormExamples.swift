import NessieUI
import SwiftUI

/// Making something new. Copy this for any create screen.
///
/// Structure: a `NessieScreen`; each input in a `NessieFormField` that carries its label, help and
/// error; required fields first; one primary action in a `nessieBottomBar`, disabled until the form
/// can be sent and busy while it is. An error is said under the field it belongs to, in a sentence.
/// A form that edits something that already exists saves as it changes instead: see `SettingsExample`.
struct FormExample: View {
  @State private var title = ""
  @State private var details = ""
  @State private var priority: String? = "normal"
  @State private var owner: String?
  @State private var due = Date(timeIntervalSince1970: 1_797_000_000)
  @State private var hasDue = false
  @State private var attempted = false
  @State private var sending = false

  private var titleError: String? { attempted && title.isEmpty ? "Give the ticket a title." : nil }

  private func send() {
    attempted = true
    guard !title.isEmpty else { return }
    sending = true
  }

  var body: some View {
    NessieScreen {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieFormField("Title", isRequired: true, error: titleError) {
          NessieTextField("What needs doing?", text: $title, hasError: titleError != nil)
        }
        NessieFormField("Details", help: "Anything the owner needs to start.") {
          NessieTextArea("Add details", text: $details)
        }
        NessieFormField("Priority") {
          NessieSelect(
            "Priority", selection: $priority,
            options: [NessieOption("low", "Low"), NessieOption("normal", "Normal"), NessieOption("high", "High")])
        }
        NessieFormField("Owner", help: "Leave empty to decide later.") {
          NessieSelect(
            "Choose an owner", selection: $owner,
            options: ExampleData.owners.map { NessieOption($0, $0) })
        }
      }
      .nessiePageMargin()
      NessieSection {
        NessieSwitchRow("Set a due date", isOn: $hasDue)
        if hasDue { NessieDateField("Due", selection: $due).padding(.horizontal, NessieSpace.s16) }
      }
    }
    .nessieBottomBar {
      NessieButton("Create ticket", variant: .primary, fullWidth: true, isLoading: sending, action: send)
    }
    .nessieTopBar("New ticket", leading: .close({}))
  }
}

/// Settings that already exist. Copy this for any screen that changes saved values.
///
/// Structure: a grouped `NessieScreen`; `NessieSection`s with a title and a footer that says what the
/// group does; each change saves at once and `NessieSaveStatus` says so, so there is no Save button;
/// a control that cannot be changed says why; the destructive action sits alone in the last section
/// and asks first with `nessieConfirm`.
struct SettingsExample: View {
  @State private var mentions = true
  @State private var digest = false
  @State private var quiet = "evenings"
  @State private var language: String? = "en"
  @State private var save = NessieSaveState.saved
  @State private var confirmLeave = false

  private func saving<Value>(_ binding: Binding<Value>) -> Binding<Value> {
    Binding(
      get: { binding.wrappedValue },
      set: { value in
        binding.wrappedValue = value
        save = .saving
        Task {
          try? await Task.sleep(nanoseconds: 500_000_000)
          save = .saved
        }
      })
  }

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieSaveStatus(save).nessiePageMargin()
      NessieSection("Notifications", footer: "Sent to this phone. Email follows your account settings.") {
        NessieSwitchRow("Mentions", detail: "When someone mentions you.", icon: .notifications, isOn: saving($mentions))
        NessieSwitchRow("Weekly digest", icon: .mail, isOn: saving($digest))
        NessieSwitchRow(
          "Security alerts", icon: .shieldCheck, isOn: .constant(true), lockedReason: "Required by your organisation.")
      }
      NessieSection("Quiet hours") {
        NessieChoiceRow("Never", isSelected: quiet == "never") { saving($quiet).wrappedValue = "never" }
        NessieChoiceRow("Evenings", detail: "18:00 to 08:00", isSelected: quiet == "evenings") {
          saving($quiet).wrappedValue = "evenings"
        }
        NessieChoiceRow("Weekends too", isSelected: quiet == "weekends") { saving($quiet).wrappedValue = "weekends" }
      }
      NessieSection("Language") {
        NessieSelect(
          "Language", selection: saving($language),
          options: [NessieOption("en", "English"), NessieOption("cs", "Čeština"), NessieOption("de", "Deutsch")]
        )
        .padding(NessieSpace.s8)
      }
      NessieSection(footer: "You lose access to this team’s channels and documents.") {
        NessieListRow("Leave team", leading: .icon(.signOut, tone: .danger), destructive: true) { confirmLeave = true }
      }
    }
    .nessieTopBar("Settings")
    .nessieConfirm(
      "Leave Brightwater?", isPresented: $confirmLeave, message: "An owner has to invite you back.",
      confirmTitle: "Leave team", cancelTitle: "Stay"
    ) {}
  }
}

/// One step of a setup. Copy this for onboarding, connecting an account, pairing a device.
///
/// Structure: a `NessieScreen` with one decision; a `NessieProgressBar` saying how far along;
/// the choice as `NessieChoiceRow`s; a `NessieStepList` only where the flow reports work it is
/// doing; Continue and Back in a `nessieBottomBar`. Leaving is always possible from the top bar.
struct SetupExample: View {
  @State private var visibility = "team"

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieProgressBar(value: 0.5, label: "Step 2 of 4").nessiePageMargin()
      NessiePageHeader("Who can see this mailbox?", subtitle: "You can change this later in Settings.")
      NessieSection {
        NessieChoiceRow("Only me", detail: "Mail stays private to you.", isSelected: visibility == "me") {
          visibility = "me"
        }
        NessieChoiceRow(
          "My team", detail: "Everyone in Finance can read and reply.", isSelected: visibility == "team"
        ) {
          visibility = "team"
        }
        NessieChoiceRow("Chosen people", detail: "Pick them on the next step.", isSelected: visibility == "some") {
          visibility = "some"
        }
      }
      NessieSectionHeader("Progress")
      NessieStepList([
        NessieStep("Connect the mailbox", detail: "ana@brightwater.example", state: .done),
        NessieStep("Choose who can see it", state: .current),
        NessieStep("Send a test message", state: .pending),
        NessieStep("Finish", state: .pending)
      ])
      .nessiePageMargin()
    }
    .nessieBottomBar {
      NessieButtonRow {
        NessieButton("Continue", variant: .primary, fullWidth: true) {}
        NessieButton("Back", fullWidth: true) {}
      }
    }
    .nessieTopBar("Connect a mailbox", leading: .close({}))
  }
}
