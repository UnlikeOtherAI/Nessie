package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.HttpUrl
import org.json.JSONObject
import java.util.UUID

/**
 * The person's sign-in to Nessie Family, kept by the app itself. Signing in happens once in the
 * phone's browser; from then on the app renews its access by itself, before it runs out and
 * whenever it comes back to the front, and every native screen reads with `token`.
 *
 * Everything here runs on the main thread; only `token` is read from elsewhere.
 */
internal class FamilyAccount(
    val endpoint: HttpUrl,
    private val store: FamilyCredentialStore,
    /** The sign-in the browser is busy with, so the app can finish it if Android restarts it. */
    private val open: FamilyCredentialStore,
    private val scope: CoroutineScope,
    /** Shows the sign-in page in the phone's browser; false when the phone has none. */
    private val browse: (Uri) -> Boolean,
) {
    enum class Phase {
        /** Reading the stored sign-in. */
        Starting, SignedOut, SigningIn,

        /** Signed in, with no family yet: the person names one. */
        Naming, SignedIn
    }

    /** What the person is told when something stood in the way (a key of `app.signIn.problem.*`). */
    enum class Problem(val key: String) {
        Offline("offline"), Refused("refused"), NoAccess("noAccess"), Busy("busy"), Ended("ended")
    }

    var phase by mutableStateOf(Phase.Starting)
        private set
    var problem by mutableStateOf<Problem?>(null)
        private set
    var account by mutableStateOf(JSONObject())
        private set

    /** Who is signed in to which family; a different value is a different app. */
    var generation by mutableStateOf("")
        private set

    /** Counts the grants taken in, so screens read again with a fresh one. */
    var revision by mutableStateOf(0)
        private set

    @Volatile var token = ""
        private set

    private val client = FamilyAuthClient(endpoint)
    private var renewal: Deferred<Boolean>? = null
    private var timer: Job? = null
    private var lastRefusal = 0L
    private var attempt: FamilySignInAttempt? = null
    private var exchanging = false
    private var before = Phase.SignedOut
    private var familyKey = UUID.randomUUID().toString()
    private var newFamily = false

    val user: JSONObject get() = account.obj("user")
    val context: JSONObject get() = account.obj("context")

    /** The person's families, for the switcher on Me. */
    val families: List<JSONObject> get() = account.rows("uoaTeams").filter { it.text("interface") == "family" }

    /** Whether this sign-in has just made its family; answers yes once. */
    fun takeNewFamily(): Boolean = newFamily.also { newFamily = false }

    // Starting and renewing

    /** Picks up the stored sign-in. With no answer from the server it keeps trying by itself. */
    fun start() {
        if (phase != Phase.Starting) return
        if (store.read() == null) {
            phase = Phase.SignedOut
            return
        }
        scope.launch {
            val waits = listOf(2, 5, 15, 30)
            var tries = 0
            while (isActive && phase == Phase.Starting) {
                if (renew()) return@launch
                if (phase != Phase.Starting) return@launch
                problem = Problem.Offline
                delay(waits[minOf(tries++, waits.lastIndex)] * 1000L)
            }
        }
    }

    /** One renewal at a time: the credential works once, so a second caller waits for the first. */
    suspend fun renew(): Boolean {
        renewal?.let { return it.await() }
        val credential = store.read()
        if (credential == null) {
            end(Problem.Ended)
            return false
        }
        val task = scope.async {
            try {
                land(client.renew(credential))
                true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: FamilyAuthFailure.SignedOut) {
                end(Problem.Ended)
                false
            } catch (busy: FamilyAuthFailure.Busy) {
                schedule(maxOf(busy.seconds, 5).toLong())
                false
            } catch (_: Exception) {
                if (phase == Phase.SignedIn) schedule(15)
                false
            }
        }
        renewal = task
        return try {
            task.await()
        } finally {
            renewal = null
        }
    }

    /** A screen was refused with the access it holds. One renewal answers a burst of refusals. */
    fun refused() {
        val now = System.currentTimeMillis()
        if (phase != Phase.SignedIn || now - lastRefusal < 12_000) return
        lastRefusal = now
        scope.launch { renew() }
    }

    /**
     * The app came back to the front. Access that is about to run out is renewed now; and a person
     * who came back from the browser without signing in gets the button again. The attempt stays
     * open, so an answer that arrives later is still taken.
     */
    fun returned() {
        when (phase) {
            Phase.SignedIn -> {
                val left = (FamilyGrant.expiryOf(token)?.time ?: 0L) - System.currentTimeMillis()
                if (left < 300_000) scope.launch { renew() }
            }
            Phase.SigningIn -> if (attempt != null) scope.launch {
                delay(1500)
                if (phase == Phase.SigningIn && !exchanging) phase = before
            }
            else -> Unit
        }
    }

    private fun schedule(seconds: Long) {
        timer?.cancel()
        timer = scope.launch {
            delay(maxOf(seconds, 1) * 1000)
            renew()
        }
    }

    // Signing in and out

    fun signIn(team: String? = null) {
        if (phase != Phase.SignedOut && phase != Phase.Naming) return
        before = phase
        phase = Phase.SigningIn
        problem = null
        scope.launch {
            val next = FamilySignInAttempt(team = team.orEmpty())
            try {
                val page = client.signInPage(next, team)
                attempt = next
                open.write(next.wire())
                if (!browse(page)) throw FamilyAuthFailure.Unreachable
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                fail(error)
            }
        }
    }

    /** The sign-in page came back with its answer (`nessie-family://auth/callback?code=…&state=…`). */
    fun callback(uri: Uri) {
        val asked = attempt ?: FamilySignInAttempt.of(open.read()) ?: return
        // An answer to a sign-in this app did not start is not ours to use.
        if (exchanging || phase == Phase.SignedIn || uri.getQueryParameter("state") != asked.state) return
        exchanging = true
        if (phase != Phase.Naming) before = Phase.SignedOut
        phase = Phase.SigningIn
        problem = null
        scope.launch {
            var again: String? = null
            try {
                attempt = null
                open.clear()
                val code = FamilyAuthClient.code(uri, asked)
                land(client.exchange(code, asked))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (wants: FamilyAuthFailure.WantsFamily) {
                // The browser again, asking for the family by name; the provider knows the person by now.
                if (asked.team.isEmpty()) again = wants.team else fail(wants)
            } catch (error: Exception) {
                fail(error)
            } finally {
                exchanging = false
            }
            again?.let {
                phase = Phase.SignedOut
                signIn(it)
            }
        }
    }

    private fun fail(error: Exception) {
        problem = when (error) {
            is FamilyAuthFailure.Cancelled -> null
            is FamilyAuthFailure.Busy -> Problem.Busy
            is FamilyAuthFailure.Refused ->
                if (error.code in setOf("SERVICE_ACCESS_DENIED", "UOA_ROLE_UNRECOGNIZED")) Problem.NoAccess
                else Problem.Refused
            is FamilyAuthFailure.WantsFamily -> Problem.Refused
            else -> Problem.Offline
        }
        if (phase != Phase.Naming) phase = if (before == Phase.Naming && token.isNotEmpty()) Phase.Naming else Phase.SignedOut
    }

    /**
     * Takes a grant in: its credential is stored before its access is used, and a sign-in that
     * arrived in another kind of team moves to the person's family.
     */
    private suspend fun land(grant: FamilyGrant) {
        grant.credential?.let(store.write)
        val credential = store.read() ?: throw FamilyAuthFailure.Unreachable
        if (grant.account.obj("context").text("teamInterface") == "family") return admit(grant)
        token = grant.token
        account = grant.account
        val family = families.firstOrNull()
        if (family == null) {
            phase = Phase.Naming
            return
        }
        try {
            val moved = client.choose(family.text("organizationId"), family.text("teamId"), grant.token, credential)
            moved.credential?.let(store.write)
            admit(moved)
        } catch (_: FamilyAuthFailure.Refused) {
            throw FamilyAuthFailure.WantsFamily(family.text("teamId"))
        }
    }

    /** The person names their family; the server makes it and the sign-in moves into it. */
    fun createFamily(name: String, done: () -> Unit) {
        val credential = store.read()
        if (phase != Phase.Naming || credential == null) return done()
        problem = null
        scope.launch {
            try {
                val (organization, team) = client.createFamily(name, familyKey, token)
                familyKey = UUID.randomUUID().toString()
                newFamily = true
                try {
                    val moved = client.choose(organization, team, token, credential)
                    moved.credential?.let(store.write)
                    admit(moved)
                } catch (_: FamilyAuthFailure.Refused) {
                    // The provider wants the person there before it lets them into the new family.
                    signIn(team)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                fail(error)
            } finally {
                done()
            }
        }
    }

    /** Moves to another of the person's families. */
    fun choose(team: String) {
        val family = families.firstOrNull { it.text("teamId") == team }
        val credential = store.read()
        if (phase != Phase.SignedIn || family == null || credential == null) return
        scope.launch {
            try {
                val moved = client.choose(family.text("organizationId"), team, token, credential)
                moved.credential?.let(store.write)
                admit(moved)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: FamilyAuthFailure.Refused) {
                // The provider wants the person there for this one: the browser, asking for that family.
                timer?.cancel()
                generation = ""
                phase = Phase.SignedOut
                signIn(team)
            } catch (_: Exception) {
                problem = Problem.Offline
            }
        }
    }

    fun signOut() {
        val credential = store.read()
        val access = token
        store.clear()
        end(null)
        if (access.isNotEmpty()) scope.launch { client.signOut(access, credential) }
    }

    private fun admit(grant: FamilyGrant) {
        token = grant.token
        account = grant.account
        generation = listOf("family", user.id, context.text("teamId")).joinToString(".")
        revision += 1
        problem = null
        phase = Phase.SignedIn
        // Two minutes before the access runs out, as the web session renews.
        val left = ((grant.expiry?.time ?: (System.currentTimeMillis() + 1_500_000)) - System.currentTimeMillis()) / 1000
        schedule(left - 120)
    }

    private fun end(reason: Problem?) {
        timer?.cancel()
        if (reason != null) store.clear()
        token = ""
        account = JSONObject()
        generation = ""
        // A phone or tablet is often shared: nothing this person read stays on it.
        PageReadCache.clear()
        NativeReadCache.shared.clearAllDisk()
        problem = reason
        phase = Phase.SignedOut
    }
}
