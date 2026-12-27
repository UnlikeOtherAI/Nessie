import SwiftUI

/// One thing the + sheet can start. Disabled rows stay visible and say why when they can.
struct ChatComposerAction: Identifiable {
  let id: String
  let symbol: String
  let title: String
  var detail: String?
  var enabled = true
  let run: () -> Void
}

/// The message box's one doorway to everything beyond typing, drawn in the conversation's own palette.
struct ChatComposerActionsSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  let actions: [ChatComposerAction]
  let close: () -> Void

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 8) {
          ForEach(actions) { action in
            Button(action: action.run) {
              HStack(spacing: 12) {
                Image(systemName: action.symbol).font(.body.weight(.semibold)).foregroundStyle(palette.contentAccent)
                  .frame(width: 36, height: 36).background(palette.contentSelection, in: RoundedRectangle(cornerRadius: 9))
                VStack(alignment: .leading, spacing: 2) {
                  Text(action.title).font(.body).foregroundStyle(palette.text)
                  if let detail = action.detail {
                    Text(detail).font(.footnote).foregroundStyle(palette.textMuted)
                  }
                }
                Spacer(minLength: 0)
              }
              .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
              .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 14))
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(!action.enabled).opacity(action.enabled ? 1 : 0.5)
          }
        }.padding(16)
      }
      .background(palette.surface)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .navigationTitle(L("Add to message")).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done"), action: close) } }
    }
    .tint(palette.link).foregroundStyle(palette.text)
    .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(palette.surface)
  }
}

/// A credential was found in the draft: it is saved to the secrets vault, and the message goes out with it hidden.
@MainActor struct ChatSecretCaptureSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  let model: ChatComposerModel
  let context: ChatComposerContext
  @State private var name = ""
  @State private var inProject = false

  private var validName: Bool { name.range(of: "^[A-Z][A-Z0-9_]*$", options: .regularExpression) != nil }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(L("The raw value was stopped before chat, storage, or an agent could receive it. Saving sends only the obscured replacement."))
            .foregroundStyle(palette.text)
        }.listRowBackground(palette.controlSurface)
        Section(L("Secret key")) {
          TextField(L("Secret key"), text: $name).textInputAutocapitalization(.characters).autocorrectionDisabled()
            .font(.body.monospaced()).foregroundStyle(palette.text)
            .onChange(of: name) { _, value in if value.uppercased() != value { name = value.uppercased() } }
        }.listRowBackground(palette.controlSurface)
        Section {
          if let held = model.secret {
            Text(ChatSecretScan.masked(held.value, kind: held.kind)).font(.body.monospaced())
              .foregroundStyle(palette.text)
          }
        } header: {
          Text(L("Value"))
        } footer: {
          Text(L("Only the credential type stays visible; secret bytes are bullets."))
        }.listRowBackground(palette.controlSurface)
        if model.secret?.projectID != nil {
          Section(L("Scope")) {
            Picker(L("Scope"), selection: $inProject) {
              Text(L("Personal")).tag(false)
              Text(L("This project")).tag(true)
            }.pickerStyle(.segmented)
          }.listRowBackground(palette.controlSurface)
        }
        if let problem = model.secretError {
          Text(problem).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden).background(palette.surface).tint(palette.link)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .navigationTitle(L("Nessie detected a credential")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Discard")) { model.discardSecret() }.disabled(model.secretWorking)
        }
        ToolbarItem(placement: .confirmationAction) {
          if model.secretWorking {
            ProgressView().tint(palette.link)
          } else {
            Button(L("Save securely")) { Task { await model.saveSecret(name: name, inProject: inProject, context) } }
              .disabled(!validName)
          }
        }
      }
    }
    .onAppear { if name.isEmpty, let kind = model.secret?.kind { name = ChatSecretScan.suggestedName(for: kind) } }
    .interactiveDismissDisabled(model.secretWorking)
    .presentationDetents([.medium, .large]).presentationBackground(palette.surface)
  }
}

/// A mention reaches people who are not in the room: say how the message should get to them.
@MainActor struct ChatMentionAudienceSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  let model: ChatComposerModel
  let context: ChatComposerContext

  private func option(_ title: String, _ detail: String, _ choice: ChatComposerModel.AudienceChoice) -> some View {
    Button {
      Task { await model.chooseAudience(choice, context) }
    } label: {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.body.weight(.semibold)).foregroundStyle(palette.text)
        Text(detail).font(.footnote).foregroundStyle(palette.textMuted).multilineTextAlignment(.leading)
      }
      .padding(12).frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 14)).contentShape(Rectangle())
    }.buttonStyle(.plain).disabled(model.audience?.working == true)
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          if let held = model.audience {
            let names = held.outsiders.map(\.label).formatted(.list(type: .and))
            Text(String(format: L("Outside #%@: %@"), context.channel.label, names))
              .font(.subheadline).foregroundStyle(palette.text)
            if held.announcement {
              Text(L("This post also alerts the team, except guests, as a channel announcement."))
                .font(.footnote).foregroundStyle(palette.textMuted)
            }
            Text(L("How should this mention be delivered?")).font(.headline).foregroundStyle(palette.text)
            option(
              L("Post and send a direct message"),
              L("Post here and send each person just the message text in a direct message. Files stay here. Channel access stays the same."),
              .direct)
            if held.canInvite {
              option(
                L("Add to channel and post"),
                L("Add the mentioned people so they can read the channel history, then post here and notify them."),
                .invite)
            }
            option(
              L("Post in channel only"),
              L("Post here without adding anyone or sending the people outside this channel a mention notification."),
              .channel)
            if held.working { ProgressView().tint(palette.link).frame(maxWidth: .infinity) }
            if let problem = held.error { Text(problem).font(.footnote).foregroundStyle(palette.danger) }
          }
        }.padding(16)
      }
      .background(palette.surface)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .navigationTitle(L("Message audience")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { model.cancelAudience() }.disabled(model.audience?.working == true)
        }
      }
    }
    .tint(palette.link)
    .interactiveDismissDisabled(model.audience?.working == true)
    .presentationDetents([.medium, .large]).presentationBackground(palette.surface)
  }
}
