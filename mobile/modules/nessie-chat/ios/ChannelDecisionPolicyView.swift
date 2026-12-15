import SwiftUI

private struct DecisionReactionDraft: Identifiable {
  let key = UUID()
  var emoji: String
  var description: String
  var id: UUID { key }
}

private struct DecisionOptionDraft: Identifiable {
  let key = UUID()
  var idText: String
  var description: String
  var followUpAgentID: String
  var followUpInstructions: String
  var id: UUID { key }
}

private struct DecisionQuestionDraft: Identifiable {
  let key = UUID()
  var idText: String
  var instructions: String
  var options: [DecisionOptionDraft]
  var id: UUID { key }
}

/// Native "How agents respond" (`?section=responses`) editor inside `ChannelInfoView`.
@MainActor struct ChannelDecisionPolicyView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let boundAgents: [ChatValue]
  let onChannelUpdated: (ChatValue) -> Void

  @State private var enabled = false
  @State private var instructions = ""
  @State private var probabilityPercent = 70
  @State private var reactions: [DecisionReactionDraft] = []
  @State private var questions: [DecisionQuestionDraft] = []
  @State private var saving = false
  @State private var problem: String?
  @State private var notice: String?

  private var canManage: Bool { channel["viewerCanManage"].yes }

  private func loadFromChannel() {
    let policy = channel["decisionPolicy"]
    enabled = policy["enabled"].yes
    instructions = policy["instructions"].text
    if case .number(let prob) = policy["minimumProbability"] {
      probabilityPercent = max(0, min(100, Int((prob * 100).rounded())))
    } else {
      probabilityPercent = 70
    }
    reactions = policy["reactions"].items.map {
      DecisionReactionDraft(emoji: $0["emoji"].text, description: $0["description"].text)
    }
    questions = policy["questions"].items.map { q in
      DecisionQuestionDraft(
        idText: q["id"].text,
        instructions: q["instructions"].text,
        options: q["options"].items.map { opt in
          DecisionOptionDraft(
            idText: opt["id"].text,
            description: opt["description"].text,
            followUpAgentID: opt["followUp"]["agentId"].text,
            followUpInstructions: opt["followUp"]["instructions"].text
          )
        }
      )
    }
  }

  private func validIdentifier(_ text: String) -> Bool {
    guard !text.isEmpty, text.count <= 64 else { return false }
    return text.unicodeScalars.allSatisfy { scalar in
      (scalar.value >= 65 && scalar.value <= 90)
        || (scalar.value >= 97 && scalar.value <= 122)
        || (scalar.value >= 48 && scalar.value <= 57)
        || scalar == "_" || scalar == "-"
    }
  }

  private func buildPayload() -> (payload: [String: Any]?, error: String?) {
    let trimmedInstructions = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmedInstructions.isEmpty && (enabled || !reactions.isEmpty || !questions.isEmpty) {
      return (nil, L("Enter channel guidance before saving."))
    }
    if trimmedInstructions.count > 4000 {
      return (nil, L("Channel guidance must be 4000 characters or fewer."))
    }
    var seenEmojis = Set<String>()
    var serializedReactions: [[String: Any]] = []
    for r in reactions {
      let emoji = r.emoji.trimmingCharacters(in: .whitespacesAndNewlines)
      let desc = r.description.trimmingCharacters(in: .whitespacesAndNewlines)
      if emoji.isEmpty || emoji.count > 32 || emoji == "👀" {
        return (nil, L("Each acknowledgement needs a valid emoji other than 👀."))
      }
      guard seenEmojis.insert(emoji).inserted else {
        return (nil, L("Duplicate acknowledgement emoji."))
      }
      if desc.isEmpty || desc.count > 500 {
        return (nil, L("Each acknowledgement needs a description."))
      }
      serializedReactions.append(["emoji": emoji, "description": desc])
    }
    var seenQuestionIDs = Set<String>()
    var serializedQuestions: [[String: Any]] = []
    for q in questions {
      let qid = q.idText.trimmingCharacters(in: .whitespacesAndNewlines)
      let qInst = q.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
      guard validIdentifier(qid), seenQuestionIDs.insert(qid).inserted else {
        return (nil, L("Each question needs a unique identifier (letters, digits, _ or -)."))
      }
      if qInst.isEmpty || qInst.count > 4000 {
        return (nil, L("Each question needs instructions."))
      }
      if q.options.count < 2 || q.options.count > 16 {
        return (nil, L("Each decision question needs between 2 and 16 outcomes."))
      }
      var seenOptionIDs = Set<String>()
      var serializedOptions: [[String: Any]] = []
      var hasNoFollowUp = false
      for opt in q.options {
        let oid = opt.idText.trimmingCharacters(in: .whitespacesAndNewlines)
        let oDesc = opt.description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard validIdentifier(oid), seenOptionIDs.insert(oid).inserted else {
          return (nil, L("Each outcome needs a unique identifier (letters, digits, _ or -)."))
        }
        if oDesc.isEmpty || oDesc.count > 1000 {
          return (nil, L("Each outcome needs a description."))
        }
        var optionObj: [String: Any] = ["id": oid, "description": oDesc]
        let agentID = opt.followUpAgentID.trimmingCharacters(in: .whitespacesAndNewlines)
        if agentID.isEmpty {
          hasNoFollowUp = true
        } else {
          let fInst = opt.followUpInstructions.trimmingCharacters(in: .whitespacesAndNewlines)
          if fInst.isEmpty || fInst.count > 4000 {
            return (nil, L("Follow-up work requires instructions for the chosen agent."))
          }
          optionObj["followUp"] = ["agentId": agentID, "instructions": fInst]
        }
        serializedOptions.append(optionObj)
      }
      if !hasNoFollowUp {
        return (nil, L("At least one outcome in each question must have no follow-up work."))
      }
      serializedQuestions.append([
        "id": qid,
        "instructions": qInst,
        "options": serializedOptions,
      ])
    }
    let payload: [String: Any] = [
      "version": 1,
      "enabled": enabled,
      "instructions": trimmedInstructions,
      "minimumProbability": Double(probabilityPercent) / 100.0,
      "reactions": serializedReactions,
      "questions": serializedQuestions,
    ]
    return (payload, nil)
  }

  private func serializeStoredQuestions(_ items: [ChatValue]) -> [[String: Any]] {
    items.map { q in
      let opts: [[String: Any]] = q["options"].items.map { opt in
        var obj: [String: Any] = ["id": opt["id"].text, "description": opt["description"].text]
        let agent = opt["followUp"]["agentId"].text
        if !agent.isEmpty {
          obj["followUp"] = ["agentId": agent, "instructions": opt["followUp"]["instructions"].text]
        }
        return obj
      }
      return ["id": q["id"].text, "instructions": q["instructions"].text, "options": opts]
    }
  }

  @MainActor private func toggleEnabled(_ next: Bool) {
    guard canManage, !saving else { return }
    enabled = next
    saving = true
    problem = nil
    notice = nil
    Task {
      defer { saving = false }
      let stored = channel["decisionPolicy"]
      let payload: [String: Any] = [
        "version": 1,
        "enabled": next,
        "instructions": stored["instructions"].text,
        "minimumProbability": Double(probabilityPercent) / 100.0,
        "reactions": stored["reactions"].items.map { ["emoji": $0["emoji"].text, "description": $0["description"].text] },
        "questions": serializeStoredQuestions(stored["questions"].items),
      ]
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channel.id, "PATCH", ["decisionPolicy": payload])
        onChannelUpdated(fresh)
        notice = L("Saved")
      } catch {
        enabled = stored["enabled"].yes
        problem = error.localizedDescription
      }
    }
  }

  @MainActor private func saveAll() {
    guard canManage, !saving else { return }
    let (payload, validationError) = buildPayload()
    if let validationError {
      problem = validationError
      return
    }
    guard let payload else { return }
    saving = true
    problem = nil
    notice = nil
    Task {
      defer { saving = false }
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channel.id, "PATCH", ["decisionPolicy": payload])
        onChannelUpdated(fresh)
        notice = L("Saved")
      } catch {
        problem = error.localizedDescription
      }
    }
  }

  var body: some View {
    Form {
      if !canManage {
        Section {
          Text(L("Only members of this channel, or an organisation owner or admin, can change how its agents respond."))
            .font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
      }

      if let problem {
        Section {
          Text(problem).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
      }
      if let notice {
        Section {
          Text(notice).font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
      }

      Section {
        Toggle(L("Use Jev for this channel"), isOn: Binding(
          get: { enabled },
          set: { toggleEnabled($0) }
        ))
        .disabled(!canManage || saving)
        .listRowBackground(palette.surface)

        VStack(alignment: .leading, spacing: 4) {
          Text(L("Channel guidance")).font(.caption).foregroundStyle(palette.textMuted)
          TextEditor(text: $instructions)
            .frame(minHeight: 90)
            .scrollContentBackground(.hidden)
            .disabled(!canManage)
        }.listRowBackground(palette.surface)

        Stepper(
          String(format: L("Minimum confidence (%lld%%)"), Int64(probabilityPercent)),
          value: $probabilityPercent,
          in: 0...100,
          step: 5
        )
        .disabled(!canManage)
        .listRowBackground(palette.surface)
      }

      Section {
        ForEach($reactions) { $reaction in
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              TextField(L("Emoji"), text: $reaction.emoji).frame(width: 64)
                .disabled(!canManage)
              TextField(L("When to use it"), text: $reaction.description)
                .disabled(!canManage)
              if canManage {
                Button(role: .destructive) {
                  reactions.removeAll { $0.id == reaction.id }
                } label: {
                  Image(systemName: "trash")
                }.buttonStyle(.borderless)
              }
            }
          }.listRowBackground(palette.surface)
        }
        if canManage && reactions.count < 16 {
          Button(L("Add acknowledgement")) {
            reactions.append(DecisionReactionDraft(emoji: "✅", description: ""))
          }.listRowBackground(palette.surface)
        }
      } header: {
        Text(String(format: L("Acknowledgements (%lld)"), Int64(reactions.count)))
      }

      Section(L("Decisions and follow-up work")) {
        ForEach($questions) { $question in
          VStack(alignment: .leading, spacing: 8) {
            HStack {
              TextField(L("Identifier"), text: $question.idText)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(!canManage)
              if canManage {
                Button(role: .destructive) {
                  questions.removeAll { $0.id == question.id }
                } label: {
                  Image(systemName: "trash")
                }.buttonStyle(.borderless)
              }
            }
            TextField(L("What should be decided?"), text: $question.instructions, axis: .vertical)
              .lineLimit(2...4)
              .disabled(!canManage)
            ForEach($question.options) { $option in
              VStack(alignment: .leading, spacing: 4) {
                HStack {
                  TextField(L("Option ID"), text: $option.idText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(!canManage)
                  if canManage && question.options.count > 2 {
                    Button(role: .destructive) {
                      question.options.removeAll { $0.id == option.id }
                    } label: {
                      Image(systemName: "minus.circle")
                    }.buttonStyle(.borderless)
                  }
                }
                TextField(L("Description"), text: $option.description)
                  .disabled(!canManage)
                Picker(L("Follow-up agent"), selection: $option.followUpAgentID) {
                  Text(L("No further work")).tag("")
                  ForEach(boundAgents, id: \.id) { agent in
                    Text(agent["name"].text).tag(agent.id)
                  }
                }.disabled(!canManage)
                if !option.followUpAgentID.isEmpty {
                  TextField(L("Follow-up instructions"), text: $option.followUpInstructions, axis: .vertical)
                    .lineLimit(2...4)
                    .disabled(!canManage)
                }
              }
              .padding(8)
              .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 8))
            }
            if canManage && question.options.count < 16 {
              Button(L("Add option")) {
                question.options.append(DecisionOptionDraft(
                  idText: "option_" + String(question.options.count + 1),
                  description: "",
                  followUpAgentID: "",
                  followUpInstructions: ""))
              }.buttonStyle(.borderless)
            }
          }
          .padding(.vertical, 4)
          .listRowBackground(palette.surface)
        }
        if canManage && questions.count < 8 {
          Button(L("Add decision")) {
            questions.append(DecisionQuestionDraft(
              idText: "decision_" + String(questions.count + 1),
              instructions: "",
              options: [
                DecisionOptionDraft(
                  idText: "action",
                  description: "",
                  followUpAgentID: boundAgents.first?.id ?? "",
                  followUpInstructions: ""),
                DecisionOptionDraft(
                  idText: "unrelated",
                  description: L("This message is unrelated to the question."),
                  followUpAgentID: "",
                  followUpInstructions: ""),
              ]))
          }.listRowBackground(palette.surface)
        }
      }

      if canManage {
        Section {
          Button(saving ? L("Saving…") : L("Save")) { saveAll() }
            .disabled(saving)
            .listRowBackground(palette.surface)
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .onAppear { loadFromChannel() }
    .onChange(of: channel) { _, _ in loadFromChannel() }
  }
}
