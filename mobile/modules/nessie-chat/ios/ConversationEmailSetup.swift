import NessieUI
import SwiftUI

/// The sheet behind “Set up email triggers”: which mailbox, what happens when email arrives, and, for a
/// reply, who it goes to.
struct ConversationEmailSetupSheet: ViewModifier {
  @StateObject private var model: ConversationEmailSetupModel
  @Binding var isPresented: Bool
  let agentName: String
  /// Called once the watch is saved, with the address to open, or empty to stay.
  let saved: (String) -> Void

  init(
    api: ChatAPI, place: ConversationEmailSetupModel.Place, agentName: String, isPresented: Binding<Bool>,
    saved: @escaping (String) -> Void
  ) {
    _model = StateObject(wrappedValue: ConversationEmailSetupModel(api: api, place: place))
    _isPresented = isPresented
    self.agentName = agentName
    self.saved = saved
  }

  func body(content: Content) -> some View {
    content.nessieSheet(
      L("Set up email triggers"), isPresented: $isPresented, size: .large,
      confirm: NessieSheetAction(L("Save"), disabled: model.readBlocked, isLoading: model.saving) {
        Task {
          guard let destination = await model.save() else { return }
          isPresented = false
          saved(destination)
        }
      }
    ) {
      ConversationEmailSetupForm(model: model, agentName: agentName) { address in
        isPresented = false
        saved(address)
      }
    }
    .onChange(of: isPresented) { _, open in
      if open { model.reset() }
    }
  }
}

private struct ConversationEmailSetupForm: View {
  @ObservedObject var model: ConversationEmailSetupModel
  let agentName: String
  let open: (String) -> Void

  private var behaviours: [NessieOption<String>] {
    var items = [NessieOption("review", L("Review email"))]
    if model.choice != nil { items.append(NessieOption("draft", L("Prepare a reply"))) }
    if model.automaticOffered { items.append(NessieOption("automatic", L("Reply automatically"))) }
    return items
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(String(format: L("Choose a mailbox and what %@ does when email arrives."), agentName))
        .nessieText(.label, .inkMuted)
      NessieFormField(L("Trigger name")) {
        NessieTextField(L("Trigger name"), text: $model.name)
      }
      mailbox
      NessieFormField(L("What happens next")) {
        NessieSelect(L("What happens next"), selection: $model.behaviour, options: behaviours)
      }
      if model.replies { sender }
      if model.automatic { automaticTerms }
      inbox
      if model.readBlocked { access }
      NessieFormField(L("Instructions")) {
        NessieTextArea(L("Instructions"), text: $model.instructions)
      }
      if model.place.ownConversation { placement }
      if let problem = model.problem { NessieNotice(problem, tone: .danger) }
    }
    .nessiePageMargin()
    .task { await model.load() }
  }

  private var mailbox: some View {
    NessieFormField(L("Mailbox")) {
      NessieSelect(
        L("Choose a mailbox"), selection: $model.account,
        options: model.accounts.map {
          NessieOption(ConversationEmailSetupModel.key($0["account"]), $0["label"].text)
        })
      if model.loading { NessieSpinner(L("Loading…")) }
      if model.optionsFailed {
        NessieErrorState(L("The current email source could not be checked."), layout: .inline) {
          Task { await model.load() }
        }
      }
    }
  }

  private var sender: some View {
    NessieFormField(
      L("Reply only to emails from"),
      help: model.choice.map {
        String(format: L("Replies are sent from %@."), ConversationEmailSetupModel.address($0["label"].text))
      }
    ) {
      NessieSelect(
        L("Choose an address"), selection: $model.sender,
        options: model.correspondents.map {
          NessieOption(
            ConversationEmailSetupModel.key($0["account"]), ConversationEmailSetupModel.address($0["label"].text))
        })
    }
  }

  @ViewBuilder private var automaticTerms: some View {
    if let choice = model.choice, let correspondent = model.correspondent {
      Text(String(
        format: L("%1$@ will reply to %2$@ from %3$@, in the same email thread. "
          + "It never copies anyone in or starts new emails."),
        agentName, ConversationEmailSetupModel.address(correspondent["label"].text),
        ConversationEmailSetupModel.address(choice["label"].text)))
        .nessieText(.label, .inkMuted)
    }
    NessieFormField(L("Allow for")) {
      NessieSelect(
        L("Allow for"), selection: $model.duration,
        options: [
          NessieOption("10m", L("10 minutes")), NessieOption("today", L("Today")),
          NessieOption("30d", L("30 days")), NessieOption("forever", L("Until I stop it")),
        ])
    }
  }

  @ViewBuilder private var inbox: some View {
    if model.inboxTaken, let sentence = model.inboxSentence {
      NessieNotice(sentence) {
        if model.canHandOver {
          NessieButton(
            String(format: L("Let %@ answer instead"), agentName), size: .compact, isLoading: model.handingOver
          ) { Task { await model.handOver() } }
          .disabled(model.handingOver)
        }
      }
    }
    if let problem = model.handoverProblem { NessieNotice(problem, tone: .danger) }
  }

  private var access: some View {
    NessieNotice(
      L("This agent needs mailbox read access and enabled mail tools before it can review arrivals."),
      tone: .danger
    ) {
      if let address = model.accessAddress {
        NessieLink(L("Open account Access")) { open(address) }
      }
    }
  }

  private var placement: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(L(model.place.hereOffered && model.postHere
        ? "Its updates will appear in this conversation."
        : "Its updates will appear in a conversation of their own."))
        .nessieText(.label, .inkMuted)
      if model.place.hereOffered {
        NessieSwitchRow(L("Post in this conversation instead"), isOn: $model.postHere)
      }
    }
  }
}
