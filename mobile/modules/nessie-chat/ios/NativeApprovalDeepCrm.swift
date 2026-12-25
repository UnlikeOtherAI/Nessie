import SwiftUI

/// DeepCRM's `input_required` answer: its own words, which agent asked for whom and in which team, the tool and
/// its arguments, and who may answer, in words. DeepCRM decides who may press from the viewer's live sign-in, so
/// the card reads that standing before it offers a press and says why when it does not.
struct NativeDeepCrmApproval: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.locale) private var locale
  let env: NativeApprovalEnv
  @State private var viewer: NativeDeepCrmViewer?
  @State private var unread = false
  @State private var resolverName = ""
  @State private var note = ""

  private var context: NativeDeepCrmContext? { NativeDeepCrmContext(env.context["deepCrm"]) }

  @MainActor private func readStanding() async {
    unread = false
    do {
      let products = try await env.api.get("/api/v1/integrations/products")
      viewer = NativeDeepCrmViewer.read(products: products, userID: env.api.userID, teamID: env.api.teamID)
      unread = viewer == nil
    } catch {
      if Task.isCancelled { return }
      viewer = nil
      unread = true
    }
  }

  @MainActor private func readResolver() async {
    let resolver = env.approval["resolverId"].text
    guard !resolver.isEmpty, !NativeApprovalModel.sameID(resolver, env.api.userID),
      let people = try? await env.api.get("/api/v1/identity/users") else { return }
    resolverName = people.items.first { NativeApprovalModel.sameID($0.id, resolver) }?["displayName"].text ?? ""
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let context {
        content(context)
      } else {
        Text(L("This request could not be read.")).font(.caption).foregroundStyle(palette.danger)
      }
    }
    .task(id: env.id + "#\(env.refusals)" + (env.active ? "#live" : "#closed")) {
      if env.active { await readStanding() }
    }
    .task(id: env.approval["resolverId"].text) { await readResolver() }
  }

  @ViewBuilder private func content(_ context: NativeDeepCrmContext) -> some View {
    let standing = viewer.map { NativeDeepCrmStanding.of(context, viewer: $0) }
    let team = context.teamName ?? L("this team")
    Text(context.message).font(.headline)
    Text(String(format: L("%1$@ · asked by %2$@ · in DeepCRM for %3$@"), context.agentName,
      context.requesterName ?? L("someone"), team)).font(.caption).foregroundStyle(palette.textMuted)
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(context.tool).font(.caption.monospaced())
      if !context.argumentsSummary.isEmpty {
        Text(context.argumentsSummary).font(.caption).foregroundStyle(palette.textMuted)
      }
    }
    if env.active {
      active(context, standing: standing, team: team)
    } else {
      resolved(context, team: team)
    }
  }

  @ViewBuilder private func active(
    _ context: NativeDeepCrmContext, standing: NativeDeepCrmStanding?, team: String
  ) -> some View {
    let confirm = context.kind == .confirm
    let canPress = standing == .mayPress && !env.busy
    if let standing {
      let allowed = nativeDeepCrmWhoMayDecide(context)
      let why = reason(standing, context, team: team)
      if let why, why != allowed { Text(allowed).font(.caption).foregroundStyle(palette.textMuted) }
      Text(why ?? allowed).font(.caption).foregroundStyle(palette.textMuted)
    } else if unread {
      Text(L("DeepCRM's state for this team could not be read.")).font(.caption).foregroundStyle(palette.danger)
      NativeCardButton(title: L("Try again")) { Task { await readStanding() } }
    } else {
      ProgressView()
    }
    if !confirm, standing == .mayPress {
      VStack(alignment: .leading, spacing: 4) {
        Text(L("Note (optional)")).font(.caption).foregroundStyle(palette.textMuted)
        TextField("", text: $note).textFieldStyle(.roundedBorder).disabled(env.busy)
          .accessibilityLabel(L("Note (optional)"))
          .onChange(of: note) { _, value in if value.count > 2000 { note = String(value.prefix(2000)) } }
      }
    }
    HStack {
      NativeCardButton(title: confirm ? L("Confirm") : L("Approve"), prominent: true, disabled: !canPress) {
        env.decide("approved", confirm ? nil : note, nil)
      }
      NativeCardButton(title: confirm ? L("Don't") : L("Reject"), disabled: !canPress) {
        env.decide("rejected", confirm ? nil : note, nil)
      }
      if env.busy { ProgressView() }
    }
  }

  // MARK: Words

  /// Why the buttons are disabled for this viewer; nil when they may press.
  private func reason(_ standing: NativeDeepCrmStanding, _ context: NativeDeepCrmContext, team: String) -> String? {
    switch standing {
    case .mayPress: return nil
    case .requester: return L("You asked for this; someone else must approve it.")
    case .notSignedIn: return String(format: L("Sign in with UnlikeOtherAI in %@ to answer this."), team)
    case .notPerson, .role: return nativeDeepCrmWhoMayDecide(context)
    }
  }

  /// The line a decided card keeps: who decided and when, or why nobody could.
  @ViewBuilder private func resolved(_ context: NativeDeepCrmContext, team: String) -> some View {
    let approval = env.approval
    let status = approval["status"].text
    let confirm = context.kind == .confirm
    let note = approval["resolutionNote"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    let viewerDecided = NativeApprovalModel.sameID(approval["resolverId"].text, env.api.userID)
    let when = NativeApprovalTime.relative(approval["resolvedAt"].text, locale: locale)
    let name = resolverName.isEmpty ? L("someone") : resolverName
    let lapsed = status == "expired" || (status == "pending" && NativeApprovalModel.isExpired(approval))
    if status == "approved", !viewerDecided {
      Text(String(format: L(confirm ? "Confirmed by %1$@ · %2$@" : "Approved by %1$@ · %2$@"), name, when))
        .font(.caption.weight(.semibold))
    } else if status == "rejected" {
      if !viewerDecided {
        Text(String(format: L(confirm ? "Declined by %1$@ · %2$@" : "Rejected by %1$@ · %2$@"), name, when))
          .font(.caption.weight(.semibold))
      }
      if !note.isEmpty { Text(note).font(.caption).foregroundStyle(palette.textMuted) }
    } else if lapsed {
      Text(expiredLine(approval, note: note, team: team)).font(.caption.weight(.semibold))
    } else if status != "approved" {
      Text(L("No longer waiting for a decision.")).font(.caption.weight(.semibold))
    }
  }

  private func expiredLine(_ approval: ChatValue, note: String, team: String) -> String {
    if note == "tool_changed" { return L("DeepCRM changed this tool before anyone decided") }
    if note == "team_off" { return String(format: L("DeepCRM was turned off for %@ before anyone decided"), team) }
    let duration = NativeApprovalTime.waited(created: approval["createdAt"].text, expires: approval["expiresAt"].text,
      locale: locale) ?? L("the time allowed")
    return String(format: L("Nobody decided within %@"), duration)
  }
}

/// Who may decide, always said.
func nativeDeepCrmWhoMayDecide(_ context: NativeDeepCrmContext) -> String {
  guard let name = context.requesterName else {
    if context.kind == .confirm { return L("Only the person who requested this can confirm it.") }
    return context.requiredRole == "owner"
      ? L("A different team owner must approve this.") : L("A different team admin or owner must approve this.")
  }
  if context.kind == .confirm { return String(format: L("Only %@ can confirm this."), name) }
  return context.requiredRole == "owner"
    ? String(format: L("Only a team owner other than %@ approves this."), name)
    : String(format: L("A team admin or owner other than %@ approves this."), name)
}

/// The resolve route's own refusals, in the card's words: the standing moved since the card read it.
func nativeDeepCrmRefusal(_ code: String, _ context: NativeDeepCrmContext) -> String? {
  switch code {
  case "DEEPCRM_SIGN_IN_REQUIRED":
    return String(format: L("Sign in with UnlikeOtherAI in %@ to answer this."), context.teamName ?? L("this team"))
  case "DEEPCRM_APPROVER_MUST_DIFFER": return L("You asked for this; someone else must approve it.")
  case "DEEPCRM_APPROVER_ROLE_REQUIRED", "APPROVER_REQUIRED": return nativeDeepCrmWhoMayDecide(context)
  default: return nil
  }
}
