#if canImport(ExpoModulesCore)
import ExpoModulesCore
#endif
import os
import UIKit

extension SessionAuthority {
  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "session")

  /// One for the whole app: JavaScript, SwiftUI pages and a reloaded bridge share its bearer.
  public static let shared = SessionAuthority(
    transport: URLSessionTransport(),
    host: SessionHost(
      now: { TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000 },
      pause: { try? await Task.sleep(for: .seconds($0)) },
      keepAwake: { await BackgroundTime.begin() },
      note: { sentence in SessionAuthority.log.error("\(sentence, privacy: .public)") }),
    makeStore: {
      _ = SessionAuthority.earlierInstallForgotten
      return KeychainCredentialStore(origins: $0)
    })

  /// Runs once, before the first item of either service is read or written.
  fileprivate static let earlierInstallForgotten: Void = {
    do {
      try EarlierInstall(mark: EarlierInstall.markOfThisApp(), removeAll: KeychainItems.removeAll).forget()
    } catch {
      log.error("The secrets of an earlier install could not be removed.")
    }
  }()
}

extension SecretKeep {
  public static let shared = SecretKeep(now: { Date() }, store: {
    guard let origins = SessionAuthority.shared.bearers.origins else {
      throw SessionFailure(code: "NOT_CONFIGURED")
    }
    _ = SessionAuthority.earlierInstallForgotten
    return KeychainSecretStore(origins: origins)
  })
}

/// Lets a rotation finish when the person leaves the app in the middle of it.
@MainActor
private final class BackgroundTime {
  private var task = UIBackgroundTaskIdentifier.invalid

  static func begin() -> @Sendable () -> Void {
    let time = BackgroundTime()
    time.task = UIApplication.shared.beginBackgroundTask(withName: "nessie-session") { time.end() }
    return { Task { @MainActor in time.end() } }
  }

  private func end() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}

#if canImport(ExpoModulesCore)
struct SessionOptions: Record {
  @Field var apiOrigin = ""
  @Field var adminOrigin = ""
}

struct ExpectedTeamInput: Record {
  @Field var organizationId = ""
  @Field var teamId = ""
}

struct ExchangeInput: Record {
  @Field var providerId = ""
  @Field var code = ""
  @Field var codeVerifier = ""
  @Field var redirectUri = ""
  @Field var locale: String?
  @Field var theme: String?
  @Field var organizationId: String?
  @Field var expectedTeam: ExpectedTeamInput?
}

struct BootstrapFields: Record {
  @Field var bootstrapToken = ""
  @Field var displayName = ""
  @Field var email = ""
  @Field var password = ""
}

struct PasswordFields: Record {
  @Field var email = ""
  @Field var password = ""
}

struct TeamChoiceInput: Record {
  @Field var kind = ""
  @Field var organizationId = ""
  @Field var projectId = ""
  @Field var teamId = ""
}

/// `NessieSessionModule` in mobile/src/core/contract.ts. `index.ts` names the slots.
public final class NessieSessionModule: Module {
  public func definition() -> ModuleDefinition {
    let authority = SessionAuthority.shared
    Name("NessieSession")
    Events("onSession")

    OnCreate {
      authority.bearers.listen { [weak self] outcome in
        // Every outcome is plain JSON; one that is not is a defect of this module.
        guard let text = try? outcome.json() else { return assertionFailure("An outcome has no JSON form.") }
        self?.sendEvent("onSession", ["outcome": text])
      }
    }

    Function("configure") { (options: SessionOptions) in
      do {
        authority.bearers.origins = try SessionOrigins(api: options.apiOrigin, admin: options.adminOrigin)
      } catch {
        throw Self.exception(error)
      }
    }
    AsyncFunction("restore") { (slot: String) async throws -> String in
      try Self.requireOrigin()
      return try await authority.restore(slot == "last" ? nil : Self.slot(slot)).json()
    }
    AsyncFunction("exchange") { (input: ExchangeInput, addAccount: Bool) async throws -> String in
      try Self.requireOrigin()
      let target = input.expectedTeam.map { TeamTarget(organizationId: $0.organizationId, teamId: $0.teamId) }
      let exchange = CodeExchange(
        providerId: input.providerId, code: input.code, codeVerifier: input.codeVerifier,
        redirectUri: input.redirectUri, locale: input.locale, theme: input.theme,
        organizationId: input.organizationId, expectedTeam: target)
      return try await authority.exchange(exchange, addAccount: addAccount).json()
    }
    AsyncFunction("bootstrap") { (input: BootstrapFields) async throws -> String in
      try Self.requireOrigin()
      return try await authority.bootstrap(BootstrapInput(
        bootstrapToken: input.bootstrapToken, displayName: input.displayName,
        email: input.email, password: input.password)).json()
    }
    AsyncFunction("signInWithPassword") { (input: PasswordFields, addAccount: Bool) async throws -> String in
      try Self.requireOrigin()
      return try await authority.signInWithPassword(
        PasswordInput(email: input.email, password: input.password), addAccount: addAccount).json()
    }
    AsyncFunction("redeemCode") { (code: String) async throws -> String in
      try Self.requireOrigin()
      return try await authority.redeemCode(code).json()
    }
    AsyncFunction("switchTeam") { (choice: TeamChoiceInput) async throws -> String in
      try Self.requireOrigin()
      return try await authority.switchTeam(Self.team(choice)).json()
    }
    AsyncFunction("saveLocale") { (locale: String) async throws -> String in
      try Self.requireOrigin()
      return try await authority.saveLocale(locale).json()
    }
    AsyncFunction("accounts") { () async throws -> String in
      try Self.requireOrigin()
      do { return try await authority.accounts() } catch { throw Self.exception(error) }
    }
    AsyncFunction("signOut") { (slot: String) async throws in
      try Self.requireOrigin()
      do { try await authority.signOut(Self.slot(slot)) } catch { throw Self.exception(error) }
    }

    // `SecretKeep` in mobile/src/core/sign-in/secrets.ts. An error names what failed, never a value.
    AsyncFunction("startSignIn") { (state: String, record: String) async throws in
      do { try await SecretKeep.shared.startSignIn(state: state, record: record) } catch { throw Self.exception(error) }
    }
    AsyncFunction("claimSignIn") { (state: String) async throws -> String? in
      do { return try await SecretKeep.shared.claimSignIn(state: state) } catch { throw Self.exception(error) }
    }
    AsyncFunction("dropSignIn") { (state: String) async throws in
      do { try await SecretKeep.shared.dropSignIn(state: state) } catch { throw Self.exception(error) }
    }
    AsyncFunction("pushKey") { (name: String) async throws -> String? in
      do { return try await SecretKeep.shared.pushKey(name) } catch { throw Self.exception(error) }
    }
    AsyncFunction("keepPushKey") { (name: String, value: String) async throws in
      do { try await SecretKeep.shared.keepPushKey(name, value: value) } catch { throw Self.exception(error) }
    }
  }

  private static func requireOrigin() throws {
    if SessionAuthority.shared.bearers.origins == nil { throw exception(SessionFailure(code: "NOT_CONFIGURED")) }
  }

  private static func slot(_ key: String) throws -> AccountSlot {
    guard let slot = AccountSlot(key: key) else { throw exception(SessionFailure(code: "INVALID_SLOT")) }
    return slot
  }

  private static func team(_ choice: TeamChoiceInput) throws -> TeamChoice {
    switch choice.kind {
    case "local":
      return .local(organizationId: choice.organizationId, projectId: choice.projectId, teamId: choice.teamId)
    case "uoa":
      return .uoa(TeamTarget(organizationId: choice.organizationId, teamId: choice.teamId))
    default:
      throw exception(SessionFailure(code: "INVALID_TEAM_CHOICE"))
    }
  }

  private static func exception(_ error: Error) -> Exception {
    if let known = error as? Exception { return known }
    let code = (error as? SessionFailure)?.code ?? "SESSION_FAILED"
    return Exception(name: "NessieSession", description: code, code: code)
  }
}
#endif
