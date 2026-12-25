import Foundation

/// Moving the current account to another team.
extension SessionAuthority {
  /// The server wants the person to sign in again before it opens this team.
  private static let endedCodes: Set<String> = [
    "TEAM_SWITCH_REAUTH_REQUIRED", "NO_REFRESH_TOKEN", "INVALID_REFRESH_TOKEN"
  ]
  private static let busyPause: TimeInterval = 1.5

  private enum Opening {
    case settled(SessionOutcome)
    /// The provider has nothing to add: the current sign-in switches by rotating its credential.
    case rotate
  }

  func switchTeam(_ choice: TeamChoice) async -> SessionOutcome {
    await enqueue { await self.runSwitch(choice) }.value
  }

  private func runSwitch(_ choice: TeamChoice) async -> SessionOutcome {
    guard let place = place() else { return .offline }
    if current == nil {
      let restored = await reopen(in: place)
      guard case .signedIn = restored else { return restored }
    }
    switch choice {
    case .local(let organizationId, let projectId, let teamId):
      return await rotate("/api/auth/switch-context", fields: [
        "organizationId": organizationId, "projectId": projectId, "teamId": teamId
      ], target: nil, in: place)
    case .uoa(let target):
      if let session = current, session.team == target { return .signedIn(session) }
      switch await openWithProvider(target, in: place) {
      case .settled(let outcome): return outcome
      case .rotate:
        return await rotate("/api/auth/uoa/team", fields: [
          "organizationId": target.organizationId, "teamId": target.teamId
        ], target: target, in: place)
      }
    }
  }

  private func reopen(in place: Place) async -> SessionOutcome {
    do {
      return await refresh(try place.store.lastUsed() ?? .original)
    } catch {
      host.note("The last used account could not be read.")
      return .offline
    }
  }

  // MARK: A new proof

  /// The browser came back with a code for one exact team. The server checks the bearer before it
  /// spends the code and answers an expired one like a stranger's, so the bearer is renewed first.
  func prove(_ target: TeamTarget, with fields: [String: String]) async -> SessionOutcome {
    guard let place = place() else { return .offline }
    let renewed: SessionOutcome
    if let session = current { renewed = await refresh(session.slot) } else { renewed = await reopen(in: place) }
    switch renewed {
    case .signedIn: break
    case .unavailable where current != nil: break
    default: return renewed
    }
    guard let session = current else { return .signedOut(code: nil) }
    return await adopt(await ask(for: target, with: fields, as: session, in: place, replays: 0),
                       for: target, from: session, in: place)
  }

  private func ask(
    for target: TeamTarget, with fields: [String: String], as session: SignedInSession, in place: Place, replays: Int
  ) async -> SessionAnswer {
    var body: [String: Any] = fields
    if fields["code"] == nil { body["teamSession"] = true }
    body["expectedTeam"] = ["organizationId": target.organizationId, "teamId": target.teamId]
    do {
      guard let credential = try credential(of: session.slot, in: place) else { return SessionAnswer(lost: false) }
      let call = try SessionCall(path: "/api/auth/session", fields: body, bearer: session.token)
      return await deliver(call, as: session.slot, cookies: [session.slot: credential], in: place, replays: replays)
    } catch {
      host.note("The credential could not be read.")
      return SessionAnswer(lost: false)
    }
  }

  /// The answer is a new sign-in that takes this account's slot, so it is checked before it is stored.
  /// Until then the old credential, which the server left alone, is the one that counts.
  private func adopt(
    _ answer: SessionAnswer, for target: TeamTarget, from session: SignedInSession, in place: Place
  ) async -> SessionOutcome {
    guard let payload = answer.payload else { return outcome(of: answer, target: target) }
    guard case .replaced(let credential) = answer.change else {
      return .unavailable(status: answer.status, retryAfter: nil)
    }
    guard payload.team == target, payload.scope.user == session.scope.user else {
      await revoke(credential, bearer: payload.token, slot: session.slot, in: place)
      return .refused(code: "TEAM_TARGET_MISMATCH")
    }
    guard keep(answer.change, for: session.slot, in: place) else {
      return .unavailable(status: answer.status, retryAfter: nil)
    }
    return .signedIn(admit(payload, in: session.slot, at: place))
  }

  // MARK: A switch without the browser

  /// The provider opens another of the person's teams from the sign-in they already have. Only the
  /// provider's own team for that sign-in is reached by rotating it (`TEAM_SESSION_OWN_TEAM`).
  private func openWithProvider(_ target: TeamTarget, in place: Place) async -> Opening {
    var renewed = false, waited = false
    while let session = current {
      let answer = await ask(for: target, with: ["providerId": "uoa"], as: session, in: place, replays: 1)
      let code = answer.code ?? ""
      if answer.payload != nil || code.isEmpty {
        return .settled(await adopt(answer, for: target, from: session, in: place))
      }
      let ended = Self.endedCodes.contains(code)
      if code == "TEAM_SESSION_OWN_TEAM" { return .rotate }
      if !renewed, ended || code == "TEAM_IDENTITY_MISMATCH" || code == "TEAM_SWITCH_CONFLICT" {
        // An expired bearer or a credential that was already rotated reads as any of these.
        renewed = true
        let renewal = await refresh(session.slot)
        guard case .signedIn(let next) = renewal else { return .settled(renewal) }
        if next.team == target { return .settled(renewal) }
      } else if ended {
        return .settled(.reauthorise(code: "INTERACTION_REQUIRED", target: target))
      } else if code == "TEAM_SWITCH_CONFLICT" || code == "TEAM_SWITCH_UNAVAILABLE" {
        guard !waited else { return .rotate }
        waited = true
        await host.pause(Self.busyPause)
      } else {
        return .settled(outcome(of: answer, target: target))
      }
    }
    return .settled(.signedOut(code: nil))
  }

  /// `target` is set for a team of the identity provider, whose switch rotates the credential.
  private func rotate(
    _ path: String, fields: [String: String], target: TeamTarget?, in place: Place
  ) async -> SessionOutcome {
    var renewed = false
    while let session = current {
      let slot = session.slot
      if target != nil, let wait = limit(on: slot) { return .unavailable(status: 429, retryAfter: wait) }
      let answer: SessionAnswer
      do {
        guard let credential = try credential(of: slot, in: place) else { return end(slot, code: nil, in: place) }
        let call = try SessionCall(path: path, fields: fields, bearer: session.token)
        answer = await deliver(call, as: slot, cookies: [slot: credential], in: place, replays: 2)
      } catch {
        host.note("The credential could not be read.")
        return .offline
      }
      let kept = keep(answer.change, for: slot, in: place)
      let code = answer.code ?? ""
      if answer.change == .cleared || Self.endedCodes.contains(code) {
        return end(slot, code: answer.code, in: place)
      }
      if target != nil, answer.status == 429 { limit(slot, for: answer.retryAfter) }
      if let payload = answer.payload {
        guard kept, target == nil || answer.change != nil else {
          return .unavailable(status: answer.status, retryAfter: nil)
        }
        return .signedIn(admit(payload, in: slot, at: place))
      }
      guard !renewed, answer.status == 401 || code == "TEAM_SWITCH_CONFLICT" else {
        return outcome(of: answer, target: target)
      }
      renewed = true
      let renewal = await refresh(slot)
      guard case .signedIn(let next) = renewal else { return renewal }
      // A switch whose answer was lost is finished by the next renewal.
      if let target, next.team == target { return renewal }
    }
    return .signedOut(code: nil)
  }
}
