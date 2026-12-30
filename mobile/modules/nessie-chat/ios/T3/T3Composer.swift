import SwiftUI

/// T3's composer: one line at rest, and the text above its controls while someone writes.
struct T3Composer: View {
  @Environment(\.t3Look) private var look
  @Environment(\.scenePhase) private var phase
  let model: T3SessionModel
  let button: T3Mark?
  let labels: T3Labels?
  let openModels: () -> Void
  let openDrawer: (String) -> Void
  @FocusState private var writing: Bool
  @State private var dictation: ChatDictation

  init(
    model: T3SessionModel, button: T3Mark?, labels: T3Labels?, openModels: @escaping () -> Void,
    openDrawer: @escaping (String) -> Void
  ) {
    self.model = model
    self.button = button
    self.labels = labels
    self.openModels = openModels
    self.openDrawer = openDrawer
    _dictation = State(initialValue: ChatDictation(api: model.api))
  }

  private var expanded: Bool { writing || !model.draft.text.isEmpty }
  private var running: Bool { model.run != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ChatDictationNotice(dictation: dictation)
      let shape = RoundedRectangle(cornerRadius: 27, style: .circular)
      T3ComposerLayout(expanded: expanded) {
        editor
        plus
        HStack(spacing: 0) {
          modelButton
          microphone
          action
        }
      }
      .padding(.vertical, expanded ? 4 : 2).padding(.horizontal, 2)
      .contentShape(shape)
      .onTapGesture { if model.canSend { writing = true } }
      .t3Glass(look, in: shape, tint: .composer)
      if let reason {
        Text(reason).t3Text(.tiny, .regular, .muted).padding(.horizontal, 16)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .animation(.easeOut(duration: 0.18), value: expanded)
    .chatDictationLifetime(dictation, phase: phase)
  }

  /// Why nothing can be sent, or who else reads what is.
  private var reason: String? {
    if !model.canSend, model.currentRead {
      return devText(model.detail["bridgeReady"].yes ? "t3Session.ticketPlaceholder" : "t3Session.readOnlyPlaceholder")
    }
    let agent = model.detail["launchingAgent"]["name"].text
    return expanded && !agent.isEmpty ? devText("t3Session.steering.managedBy", ["agent": agent]) : nil
  }

  private var editor: some View {
    let text = Binding(get: { model.draft.text }, set: { if !model.busy { model.draft.text = $0 } })
    let hint = labels?.ask ?? devText("t3Session.askAnything")
    return TextField(hint, text: text, prompt: Text(hint).foregroundStyle(look[.muted]), axis: .vertical)
      .font(look.font(.body)).foregroundStyle(look[.foreground]).tint(look[.primary])
      .lineSpacing(look.leading(.body)).lineLimit(expanded ? 1...8 : 1...1)
      .focused($writing).disabled(!model.canSend)
      .accessibilityIdentifier("nessie.t3.composer")
  }

  private var plus: some View {
    Menu {
      if model.canQueue {
        Button { model.send(queue: true) } label: { Label(devText("t3Session.queue"), systemImage: "clock") }
        Divider()
      }
      Button { openDrawer("computers") } label: {
        Label(devText("sections.computers"), systemImage: "desktopcomputer")
      }
      if model.drawing?.agentRows.isEmpty == false {
        Button { openDrawer("agents") } label: {
          Label(model.drawing?.labels.agentList ?? "", systemImage: "person.2")
        }
      }
      Divider()
      drawer("workspace", "folder")
      drawer("branches", "arrow.triangle.branch")
      drawer("terminal", "terminal")
    } label: {
      T3Symbol("plus", 20, scales: true).foregroundStyle(look[.foreground])
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .accessibilityLabel(L("More"))
  }

  private func drawer(_ kind: String, _ symbol: String) -> some View {
    Button { openDrawer(kind) } label: { Label(devWord("t3Session.drawers", kind), systemImage: symbol) }
      .disabled(!model.currentRead)
  }

  @ViewBuilder private var modelButton: some View {
    if let button {
      Button {
        writing = false
        openModels()
      } label: {
        HStack(spacing: 8) {
          T3ProviderIcon(mark: button, size: 18, ground: .card)
          if expanded {
            Text(button.name ?? "").t3Text(.label, .medium).lineLimit(1)
            if let summary = button.summary, !summary.isEmpty {
              Text(summary).t3Text(.tiny, .regular, .muted).lineLimit(1).layoutPriority(-1)
            }
          }
          T3Symbol("chevron.down", 10).foregroundStyle(look[.foreground])
        }
        .padding(.horizontal, 8).frame(minHeight: 44).contentShape(Rectangle())
      }
      .buttonStyle(.nessieFade).disabled(model.busy || !model.canSend).opacity(model.canSend ? 1 : 0.45)
      .accessibilityLabel(devText("t3Session.chooseProvider"))
      .accessibilityValue(
        [button.label == button.name ? nil : button.label, button.name, button.summary]
          .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
      .accessibilityIdentifier("nessie.t3.model")
    }
  }

  private var microphone: some View {
    Button {
      Task { await dictation.toggle { model.draft.text = chatDictatedText(model.draft.text, $0) } }
    } label: {
      Group {
        if dictation.state == .transcribing {
          ProgressView().controlSize(.small)
        } else {
          T3Symbol(dictation.active ? "stop.fill" : "mic", 20)
            .foregroundStyle(look[dictation.active ? .danger : .foreground])
        }
      }.frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade).disabled(!model.canSend || model.busy)
    .accessibilityLabel(L("Dictation"))
    .modifier(T3DictationQuestion(dictation: dictation))
  }

  @ViewBuilder private var action: some View {
    if model.busy {
      ProgressView().controlSize(.small).frame(width: 44, height: 44)
    } else if running, model.draft.text.isEmpty {
      Button { model.interrupt() } label: { circle("stop.fill", ink: .danger, ground: look[.dangerSoft]) }
        .buttonStyle(.nessieFade).disabled(!model.canSend).accessibilityLabel(labels?.stop ?? L("Stop"))
    } else {
      let send = circle(
        "arrow.up", ink: model.sendable ? nil : .foreground,
        ground: model.sendable ? look[.primary] : look[.foreground].opacity(0.12))
      Group {
        if model.canQueue {
          Menu {
            Button { model.send(queue: true) } label: { Label(devText("t3Session.queue"), systemImage: "clock") }
          } label: { send } primaryAction: { model.send() }
        } else {
          Button { model.send() } label: { send }.buttonStyle(.nessieFade)
        }
      }
      .disabled(!model.sendable).accessibilityLabel(devText("t3Session.send"))
      .accessibilityIdentifier("nessie.t3.send")
    }
  }

  private func circle(_ symbol: String, ink: T3Look.Ink?, ground: Color) -> some View {
    T3Symbol(symbol, 16, .semibold)
      .foregroundStyle(ink.map { look[$0] } ?? .white).opacity(ink == .foreground ? 0.38 : 1)
      .frame(width: 30, height: 30).background(ground, in: Circle())
      .frame(width: 44, height: 44).contentShape(Rectangle())
  }
}

/// Dictation that is not set up yet asks what to use.
private struct T3DictationQuestion: ViewModifier {
  @Bindable var dictation: ChatDictation

  func body(content: Content) -> some View {
    content.alert(
      L("Dictation"),
      isPresented: Binding(get: { dictation.question != nil }, set: { if !$0 { dictation.question = nil } }),
      presenting: dictation.question
    ) { question in
      if question.canSetUp { Button(L("Set up dictation")) { Task { await dictation.setUpDevice() } } }
      if question.canUseTeam { Button(L("Use team voice model")) { Task { await dictation.useTeamModel() } } }
      Button(L("Cancel"), role: .cancel) {}
    } message: { _ in Text(L("Local dictation is not ready on this iPhone yet.")) }
  }
}

/// The text, the plus and the controls. The text keeps its place in the view when it moves above the others, so the
/// keyboard stays up.
private struct T3ComposerLayout: Layout {
  let expanded: Bool

  private struct Sizes { let editor, plus, tail: CGSize; let width: CGFloat }

  private func sizes(_ proposal: ProposedViewSize, _ subviews: Subviews) -> Sizes {
    let width = proposal.width ?? 320
    let plus = subviews[1].sizeThatFits(.unspecified)
    let tail = subviews[2].sizeThatFits(ProposedViewSize(width: max(0, width - plus.width), height: nil))
    let room = expanded ? width - 28 : max(0, width - plus.width - tail.width - 4)
    let editor = subviews[0].sizeThatFits(ProposedViewSize(width: room, height: nil))
    return Sizes(editor: CGSize(width: room, height: editor.height), plus: plus, tail: tail, width: width)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let sizes = sizes(proposal, subviews)
    let row = max(sizes.plus.height, sizes.tail.height)
    let height = expanded ? 10 + sizes.editor.height + 4 + row : max(row, sizes.editor.height)
    return CGSize(width: sizes.width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let sizes = sizes(ProposedViewSize(width: bounds.width, height: nil), subviews)
    let row = max(sizes.plus.height, sizes.tail.height)
    let middle = bounds.maxY - row / 2
    let editor = expanded ? CGPoint(x: bounds.minX + 14, y: bounds.minY + 10)
      : CGPoint(x: bounds.minX + sizes.plus.width + 2, y: middle - sizes.editor.height / 2)
    subviews[0].place(at: editor, proposal: ProposedViewSize(sizes.editor))
    subviews[1].place(
      at: CGPoint(x: bounds.minX, y: middle), anchor: .leading, proposal: ProposedViewSize(sizes.plus))
    subviews[2].place(
      at: CGPoint(x: bounds.maxX, y: middle), anchor: .trailing, proposal: ProposedViewSize(sizes.tail))
  }
}

/// How many agents work, above the composer, with the way back to the end of the session beside it.
struct T3FloatingStatus: View {
  @Environment(\.t3Look) private var look
  let agents: String?
  let showsEnd: Bool
  let labels: T3Labels
  let toAgents: () -> Void
  let toEnd: () -> Void

  var body: some View {
    HStack(spacing: 16) {
      if let agents {
        Button(action: toAgents) {
          HStack(spacing: 6) {
            T3Symbol("person.2", 13).foregroundStyle(look[.foreground])
            Text(agents).t3Text(.small, .medium).monospacedDigit()
          }
          .padding(.horizontal, 12).frame(minHeight: 44).contentShape(Capsule())
        }.buttonStyle(.nessieFade).t3Glass(look, in: Capsule())
          .accessibilityLabel(labels.agentList).accessibilityValue(agents)
      }
      if showsEnd {
        Button(action: toEnd) {
          T3Symbol("chevron.down", 16).foregroundStyle(look[.foreground])
            .frame(width: 44, height: 44).contentShape(Circle())
        }
        .buttonStyle(.nessieFade).accessibilityLabel(labels.end).t3Glass(look, in: Circle()).transition(.opacity)
      }
    }
    .animation(.easeOut(duration: 0.2), value: showsEnd)
  }
}
