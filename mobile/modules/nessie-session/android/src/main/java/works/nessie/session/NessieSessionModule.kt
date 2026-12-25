package works.nessie.session

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import works.nessie.chat.PageSessionSource

class SessionOptions : Record {
    @Field val apiOrigin: String = ""
    @Field val adminOrigin: String = ""
}

class ExpectedTeamInput : Record {
    @Field val organizationId: String = ""
    @Field val teamId: String = ""
}

class ExchangeInput : Record {
    @Field val providerId: String = ""
    @Field val code: String = ""
    @Field val codeVerifier: String = ""
    @Field val redirectUri: String = ""
    @Field val locale: String? = null
    @Field val theme: String? = null
    @Field val organizationId: String? = null
    @Field val expectedTeam: ExpectedTeamInput? = null
}

class BootstrapFields : Record {
    @Field val bootstrapToken: String = ""
    @Field val displayName: String = ""
    @Field val email: String = ""
    @Field val password: String = ""
}

class PasswordFields : Record {
    @Field val email: String = ""
    @Field val password: String = ""
}

class TeamChoiceInput : Record {
    @Field val kind: String = ""
    @Field val organizationId: String = ""
    @Field val projectId: String = ""
    @Field val teamId: String = ""
}

/** `NessieSessionModule` in mobile/src/core/contract.ts. `index.ts` names the slots. */
class NessieSessionModule : Module() {
    private val core get() = SessionAuthority.core
    private val tell: (SessionOutcome) -> Unit = { sendEvent("onSession", mapOf("outcome" to it.json())) }

    override fun definition() = ModuleDefinition {
        Name("NessieSession")
        Events("onSession")

        OnCreate {
            appContext.reactContext?.let(SessionAuthority::attach)
            core.bearers.listener = tell
            PageSessionSource.authority = SessionAuthority
        }
        OnDestroy {
            // A reloaded bridge may have registered itself already.
            if (core.bearers.listener === tell) core.bearers.listener = null
        }

        Function("configure") { options: SessionOptions ->
            coded { core.bearers.origins = SessionOrigins(options.apiOrigin, options.adminOrigin) }
        }
        AsyncFunction("restore") Coroutine { slot: String ->
            coded { configured().restore(if (slot == "last") null else named(slot)).json() }
        }
        AsyncFunction("exchange") Coroutine { input: ExchangeInput, addAccount: Boolean ->
            coded {
                val target = input.expectedTeam?.let { TeamTarget(it.organizationId, it.teamId) }
                configured().exchange(CodeExchange(input.providerId, input.code, input.codeVerifier,
                    input.redirectUri, input.locale, input.theme, target, input.organizationId), addAccount).json()
            }
        }
        AsyncFunction("bootstrap") Coroutine { input: BootstrapFields ->
            coded {
                configured().bootstrap(BootstrapInput(input.bootstrapToken, input.displayName, input.email,
                    input.password)).json()
            }
        }
        AsyncFunction("signInWithPassword") Coroutine { input: PasswordFields, addAccount: Boolean ->
            coded { configured().signInWithPassword(PasswordInput(input.email, input.password), addAccount).json() }
        }
        AsyncFunction("redeemCode") Coroutine { code: String ->
            coded { configured().redeemCode(code).json() }
        }
        AsyncFunction("switchTeam") Coroutine { choice: TeamChoiceInput ->
            coded { configured().switchTeam(team(choice)).json() }
        }
        AsyncFunction("saveLocale") Coroutine { locale: String ->
            coded { configured().saveLocale(locale).json() }
        }
        AsyncFunction("accounts") Coroutine { ->
            coded { configured().accounts() }
        }
        AsyncFunction("signOut") Coroutine { slot: String ->
            coded { configured().signOut(named(slot)) }
        }

        // `SecretKeep` in mobile/src/core/sign-in/secrets.ts. An error names what failed, never a value.
        AsyncFunction("startSignIn") { state: String, record: String ->
            coded { SessionAuthority.secrets.startSignIn(state, record) }
        }
        AsyncFunction("claimSignIn") { state: String ->
            coded { SessionAuthority.secrets.claimSignIn(state) }
        }
        AsyncFunction("dropSignIn") { state: String ->
            coded { SessionAuthority.secrets.dropSignIn(state) }
        }
        AsyncFunction("pushKey") { name: String ->
            coded { SessionAuthority.secrets.pushKey(name) }
        }
        AsyncFunction("keepPushKey") { name: String, value: String ->
            coded { SessionAuthority.secrets.keepPushKey(name, value) }
        }
    }

    private fun configured(): SessionCore =
        core.takeIf { it.bearers.origins != null } ?: throw SessionFailure("NOT_CONFIGURED")

    private fun named(key: String): AccountSlot = AccountSlot.fromKey(key) ?: throw SessionFailure("INVALID_SLOT")

    private fun team(choice: TeamChoiceInput): TeamChoice = when (choice.kind) {
        "local" -> TeamChoice.Local(choice.organizationId, choice.projectId, choice.teamId)
        "uoa" -> TeamChoice.Uoa(TeamTarget(choice.organizationId, choice.teamId))
        else -> throw SessionFailure("INVALID_TEAM_CHOICE")
    }

    /** JavaScript sees the code alone, never what a lower layer said about the request. */
    private inline fun <T> coded(work: () -> T): T = try {
        work()
    } catch (failure: SessionFailure) {
        throw CodedException(failure.code, failure.code, null)
    }
}
