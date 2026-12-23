package works.nessie.chat

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import org.json.JSONObject
import java.security.MessageDigest
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieNotice
import works.nessie.ui.NessiePageHeader
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieSpinner
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTheme
import works.nessie.ui.NessieTone

/**
 * This installation's push address, as the system gave it. Registering it tells Nessie where to
 * send the signed-in person's alerts (`POST /api/v1/messaging/devices`).
 */
internal data class FamilyDevice(val token: String, val appVersion: String) {
    /**
     * The server hands back a proof that this installation owns the address, and asks for it
     * before the address can move to another person. The proof and the key that recovers a lost
     * one stay sealed on the device.
     */
    suspend fun register(context: Context, session: PageSession) {
        val name = MessageDigest.getInstance("SHA-256").digest(token.toByteArray())
            .joinToString("") { "%02x".format(it) }.take(32)
        val proofs = FamilyCredentialStore.keystore(context, "push-proof.$name")
        val keys = FamilyCredentialStore.keystore(context, "push-key.$name")
        val key = keys.read() ?: FamilyAuthClient.random()
        keys.write(key)
        val body = JSONObject().put("platform", "android").put("token", token).put("deviceRecoveryKey", key)
        if (appVersion.isNotEmpty()) body.put("appVersion", appVersion)
        proofs.read()?.let { body.put("ownershipProof", it) }
        val made = familyOptional { session.post("/api/v1/messaging/devices", body) } ?: return
        val proof = made.text("ownershipProof")
        if (proof.length >= 32) proofs.write(proof)
    }

    companion object {
        fun of(fields: Map<String, String>?): FamilyDevice? {
            val token = fields?.get("token").orEmpty()
            return if (token.isEmpty()) null else FamilyDevice(token, fields?.get("appVersion").orEmpty())
        }
    }
}

/** Opens a page in the phone's browser, as a tab over the app where the browser can. */
internal fun Activity.browse(page: Uri): Boolean = runCatching {
    // The extra asks for a custom tab; a browser that has none opens the page itself.
    val tab = Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) }
    startActivity(Intent(Intent.ACTION_VIEW, page).addCategory(Intent.CATEGORY_BROWSABLE).putExtras(tab))
}.isSuccess

/**
 * What the app's activity gives the family's screens: where Nessie is, the signed-in account, and
 * the browser, for the one step that is a web page: signing in, or consenting to connect an account.
 */
internal class FamilyHost(
    context: Context,
    val endpoint: HttpUrl,
    private val scope: CoroutineScope,
    store: FamilyCredentialStore = FamilyCredentialStore.keystore(context, "session"),
    private val browse: (Uri) -> Boolean,
) {
    val account = FamilyAccount(endpoint, store, FamilyCredentialStore.keystore(context, "sign-in"), scope, browse)
    val transport = FamilyTransport(context.applicationContext, endpoint) { account.token }

    init { NativeReadCache.shared.configureDiskRoot(File(context.noBackupFilesDir, "nessie-read-cache-v1")) }

    /** The requests one screen makes, with what it reads kept under its person and family. */
    fun requests(route: PageRoute): PageRequest = { options, receive -> transport.request(route, options, receive) }

    /** A family address the system opened the app with, until the shell takes it. */
    var link by mutableStateOf<String?>(null)
    var device by mutableStateOf<FamilyDevice?>(null)
    var onSession: (Boolean) -> Unit = {}

    /** Consent pages that are open in the browser: their state, and the screen that asked. */
    private val consents = ConcurrentHashMap<String, String>()

    fun route(owner: String, address: String, teams: List<JSONObject>) = PageRoute(
        owner = owner, address = address, team = account.context.text("teamId"), user = account.user.id,
        organization = account.context.text("organizationId"), revision = account.revision,
        generation = account.generation, origin = endpoint.toString().trimEnd('/'), teams = teams)

    /** A screen asks for consent to connect an account: the provider's page opens in the browser. */
    fun consent(owner: String, value: String) {
        val asked = runCatching { JSONObject(value) }.getOrNull() ?: return
        val state = asked.text("state")
        val page = Uri.parse(asked.text("authorizeUrl"))
        if (state.isEmpty() || page.scheme != "https" && page.host != endpoint.host) {
            return PageConsent.finish(owner, state, "failed", "")
        }
        consents[state] = owner
        if (!browse(page)) {
            consents.remove(state)
            PageConsent.finish(owner, state, "failed", "")
        }
    }

    /** The browser came back with an address of the app's own: a sign-in, or a consent. */
    fun returned(address: Uri) {
        if (address.scheme != FamilyAuthClient.SCHEME) return
        if (FamilyAuthClient.isCallback(address)) return account.callback(address)
        if (address.host != "consent") return
        val state = address.getQueryParameter("state").orEmpty()
        val owner = consents.remove(state) ?: return
        PageConsent.finish(owner, state, "callback", address.toString())
    }

    /** The app is in front again. A consent page left without an answer was cancelled. */
    fun resumed() {
        account.returned()
        val open = consents.toMap()
        if (open.isEmpty()) return
        scope.launch {
            delay(1_500)
            open.forEach { (state, owner) ->
                if (consents.remove(state, owner)) PageConsent.finish(owner, state, "cancelled", "")
            }
        }
    }

    fun retire() = transport.retire()
}

/** The signed-in person as the screens need them, from the account the sign-in returned. */
internal fun FamilyAccount.viewer(): FamilyViewer? {
    if (user.id.isEmpty()) return null
    val team = context.text("teamId")
    val name = families.firstOrNull { it.text("avatarTeamId").ifEmpty { it.text("teamId") } == team }
    val roles = user.strings("roleIds")
    val supervised = context.optBoolean("supervised")
    return FamilyViewer(
        userId = user.id,
        parent = roles.any { it == "owner" || it == "admin" },
        madeTheFamily = !supervised && "owner" in roles,
        supervised = supervised,
        ageBand = context.text("ageBand"),
        teamName = name?.text("label").orEmpty(),
    )
}

/**
 * The whole Nessie Family app: the sign-in screen until someone is signed in, then the family's
 * own screens. Nothing here is a web page; signing in opens the browser and comes straight back.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun FamilyApp(host: FamilyHost) {
    val context = LocalContext.current
    val account = host.account
    val dark = isSystemInDarkTheme()
    // The language the person chose, or the phone's own.
    val chosen = account.user.obj("preferences").text("language")
    val own = LocalConfiguration.current.locales[0].toLanguageTag()
    val language = chosen.ifEmpty {
        if (own.startsWith("cs")) "cs" else if (own.startsWith("en-US")) "en-US" else "en-GB"
    }
    var copy by remember(language) { mutableStateOf(PageCopy.cached(language, false)) }
    LaunchedEffect(language) {
        if (copy != null) return@LaunchedEffect
        copy = try {
            withContext(Dispatchers.IO) { PageCopy.read(context, language, false) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }
    val words = copy ?: return
    val viewer = remember(account.account) { account.viewer() }
    val signedIn = account.phase == FamilyAccount.Phase.SignedIn && viewer != null
    // The paper of who is looking: a child's is warmer.
    val child = viewer != null && viewer.presentation != FamilyPresentation.GrownUp
    val values = remember(dark, child, language) { FamilyAppearance.values(dark, child, language) }
    val theme = remember(values, dark) { FamilyAppearance.theme(values, dark) }
    LaunchedEffect(signedIn) { host.onSession(signedIn) }
    // A family made a moment ago starts with its first steps.
    LaunchedEffect(account.generation) {
        if (signedIn && account.takeNewFamily()) host.link = FamilyPaths.SETUP
    }
    PagesTheme(words, values, theme) {
        // The welcome has no bar of its own, so its paper also lies behind the clock.
        val paper = if (signedIn) NessieTheme.palette.surface else NessieTheme.palette.surfaceSunken
        Box(Modifier.fillMaxSize().background(paper).semantics { testTagsAsResourceId = true }) {
            if (signedIn) {
                // The person, their family, how it is drawn for them and the language it speaks:
                // a change in any of them is a different app.
                key(account.generation, viewer.presentation, viewer.parent, language) {
                    FamilyShell(host, words, viewer)
                }
            } else {
                FamilyWelcome(account, words)
            }
        }
    }
}

/**
 * What a person sees before the family's screens: the app starting, the one button that signs
 * them in, or the name of a family they are about to make.
 */
@Composable
private fun FamilyWelcome(account: FamilyAccount, copy: PageCopy) {
    fun fam(key: String) = copy.text("Family", key)
    val headline = rememberSaveable { (1..20).random() }
    var familyName by rememberSaveable { mutableStateOf("") }
    var making by remember { mutableStateOf(false) }
    NessieScreen(
        modifier = Modifier.testTag("family.welcome").windowInsetsPadding(WindowInsets.statusBars),
        surface = NessieScreenSurface.Grouped,
    ) {
        NessiePageMargin {
            Column(
                Modifier.fillMaxWidth().padding(top = NessieSpace.s40),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s24),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                familyArt("mark")?.let { Image(it, contentDescription = null, Modifier.size(NessieSize.avatarXxl)) }
                NessiePageHeader(fam("signIn.brand"), subtitle = fam("signIn.headlines.%02d".format(headline)))
                account.problem?.let { NessieNotice(fam("app.signIn.problem.${it.key}"), tone = NessieTone.Danger) }
                when (account.phase) {
                    FamilyAccount.Phase.Starting, FamilyAccount.Phase.SignedIn ->
                        NessieSpinner(label = fam("app.starting"))
                    FamilyAccount.Phase.SignedOut, FamilyAccount.Phase.SigningIn -> {
                        NessieButton(
                            fam("app.signIn.button"), onClick = { account.signIn() },
                            modifier = Modifier.testTag("family.sign-in"), variant = NessieButtonVariant.Primary,
                            fullWidth = true, isLoading = account.phase == FamilyAccount.Phase.SigningIn,
                        )
                        NessieText(
                            fam("app.signIn.note"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                            textAlign = TextAlign.Center,
                        )
                    }
                    FamilyAccount.Phase.Naming -> {
                        val name = familyName.trim()
                        NessieFormField(fam("app.naming.label"), help = fam("app.naming.help")) {
                            NessieTextField(familyName, { familyName = it }, fam("app.naming.placeholder"))
                        }
                        NessieButton(
                            fam("app.naming.create"),
                            onClick = {
                                if (name.isNotEmpty() && !making) {
                                    making = true
                                    account.createFamily(name) { making = false }
                                }
                            },
                            variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = making,
                            enabled = name.isNotEmpty(),
                        )
                        NessieLink(fam("app.naming.otherAccount"), onClick = { account.signOut() })
                    }
                }
            }
        }
    }
}
