import NessieUI
import SwiftUI

/// The choices most people leave alone, folded away.
struct AdminAgentMore<Content: View>: View {
  @Binding var isExpanded: Bool
  @ViewBuilder let content: () -> Content

  var body: some View {
    NessieDisclosure(adminText("agentSetup.advancedForm.more"), isExpanded: $isExpanded) {
      VStack(alignment: .leading, spacing: NessieSpace.s16, content: content).padding(.vertical, NessieSpace.s8)
    }
  }
}

/// What an agent is called and what is said beside its name.
struct AdminAgentIdentityFields: View {
  @ObservedObject var form: AdminAgentForm

  private var nameless: Bool { form.agent != nil && form.draft.name.agentTrimmed.isEmpty }

  var body: some View {
    AdminAgentField(
      adminText("agentPage.config.name"), required: true,
      error: nameless ? adminText("agentPage.config.nameRequired") : nil
    ) {
      NessieTextField(
        adminText("agentPage.config.namePlaceholder"), text: form.text(.name, \.name), hasError: nameless)
    }
    AdminAgentField(adminText("agentPage.config.role")) {
      NessieTextField(adminText("agentPage.config.rolePlaceholder"), text: form.text(.role, \.role))
    }
  }
}

/// What an agent does, and how it speaks.
struct AdminAgentBehaviourFields: View {
  @ObservedObject var form: AdminAgentForm
  var readOnly = false
  /// Files with a draft somebody still has to decide about cannot be written over.
  var instructionsLocked = false
  var styleLocked = false
  @State private var more = false

  private var custom: String {
    form.draft.style.agentTrimmed.isEmpty
      ? adminText("agents.designer.speech.none") : adminText("agents.designer.speech.custom")
  }

  /// A style of one's own has no name, so it is the choice called nothing.
  private var preset: Binding<String?> {
    Binding(
      get: { AdminAgentStyle.matching(form.draft.style)?.rawValue ?? "" },
      set: { next in
        guard let style = next.flatMap(AdminAgentStyle.init(rawValue:)) else { return }
        form.edit(.style) { $0.style = style.text }
      })
  }

  private var style: Binding<String> {
    let text = form.text(.style, \.style)
    return Binding(get: { text.wrappedValue }, set: { text.wrappedValue = String($0.prefix(AdminAgentStyle.limit)) })
  }

  var body: some View {
    AdminAgentField(adminText("agentPage.config.instructions"), help: adminText("agentPage.config.instructionsHelp")) {
      NessieTextArea(
        adminText("agentPage.config.instructionsPlaceholder"),
        text: form.text(.instructions, \.instructions), minLines: 5, maxLines: 16
      )
      .disabled(readOnly || instructionsLocked)
    }
    AdminAgentMore(isExpanded: $more) {
      if !readOnly, !styleLocked {
        AdminAgentField(adminText("agents.designer.speech.styleLabel")) {
          NessieSelect(
            custom, selection: preset,
            options: [NessieOption("", custom)] + AdminAgentStyle.allCases.map { NessieOption($0.rawValue, $0.name) })
        }
      }
      AdminAgentField(
        adminText("agents.designer.speech.ariaLabel"), help: adminText("agents.designer.speech.description")
      ) {
        NessieTextArea(adminText("agents.designer.speech.placeholder"), text: style)
          .disabled(readOnly || styleLocked)
      }
    }
  }
}

/// The voice an agent answers the telephone with. Every choice is saved as it is made.
struct AdminAgentPhoneVoice: View {
  let session: AdminSession
  let agentID: String
  let readOnly: Bool
  @StateObject private var actions = AdminAgentActions()
  @State private var picked: ChatValue?

  private var path: String { AdminAgentPath.agent(agentID, "/telephone-voice") }

  var body: some View {
    NessieSectionHeader(adminText("agentPage.settings.telephoneTitle"))
    AdminAgentLoad(
      session: session, path: "/api/v1/agents/voice/telephone/models",
      failure: adminText("agentPage.settings.telephoneUnavailable")
    ) { models in
      AdminAgentLoad(session: session, path: path, failure: adminText("agentPage.settings.telephoneUnavailable")) {
        choice(models["data"], picked ?? $0["data"])
      }
    }
    AdminAgentProblem(actions: actions)
  }

  private func name(_ model: ChatValue) -> String { model["provider"].text + "/" + model["model"].text }

  private func title(_ model: ChatValue) -> String {
    let provider = model["provider"].text
    let shown = provider == "openai" ? adminText("agentPage.settings.telephoneOpenAi") : provider
    return shown + " · " + model["model"].text
  }

  @ViewBuilder private func choice(_ answer: ChatValue, _ chosen: ChatValue) -> some View {
    let models = answer["models"].items
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let current = models.first(where: { name($0) == name(chosen) }) ?? models.first {
        let voices = current["voices"].items.map { $0["voice"].text }
        let voice = voices.contains(chosen["voice"].text) ? chosen["voice"].text : voices.first ?? ""
        if readOnly {
          NessieSection {
            NessieValueRow(adminText("agentPage.settings.telephoneModel"), value: title(current))
            NessieValueRow(adminText("agentPage.settings.telephoneVoice"), value: voice)
          }
        } else {
          AdminAgentField(adminText("agentPage.settings.telephoneModel")) {
            NessieSelect(
              title(current),
              selection: Binding<String?>(
                get: { name(current) },
                set: { next in
                  guard let model = models.first(where: { name($0) == next }) else { return }
                  put(model, model["voices"].items.first?["voice"].text ?? "")
                }),
              options: models.map { NessieOption(name($0), title($0)) })
          }
          AdminAgentField(adminText("agentPage.settings.telephoneVoice")) {
            NessieSelect(
              voice, selection: Binding<String?>(get: { voice }, set: { if let next = $0 { put(current, next) } }),
              options: voices.map { NessieOption($0, $0) })
          }
        }
      } else {
        NessieEmptyState(adminText("agentPage.settings.telephoneNoModel"), icon: .phone)
      }
      let others = answer["unavailable"].items.map { providerName($0["provider"].text) }
      if !others.isEmpty {
        let names = others.joined(separator: ", ")
        AdminAgentLine(adminText("agentPage.settings.telephoneOtherProviders", ["providers": names]))
      }
    }
    .disabled(actions.busy != nil)
  }

  private func providerName(_ provider: String) -> String {
    switch provider {
    case "gemini": return "Gemini"
    case "inception": return "Inception"
    default: return provider
    }
  }

  private func put(_ model: ChatValue, _ voice: String) {
    let provider = model["provider"].text
    let name = model["model"].text
    let before = picked
    picked = .object(["provider": .string(provider), "model": .string(name), "voice": .string(voice)])
    actions.run("voice", session, fallback: adminText("agentPage.settings.telephoneSaveFailed")) {
      do {
        try await session.put(
          path,
          [
            "enabled": true, "provider": provider, "model": name,
            "voice": voice.isEmpty ? NSNull() as Any : voice as Any,
          ])
      } catch {
        picked = before
        throw error
      }
    }
  }
}
