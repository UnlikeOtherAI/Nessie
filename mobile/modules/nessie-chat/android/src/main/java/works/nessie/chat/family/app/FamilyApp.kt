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
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import org.json.JSONObject
import works.nessie.family.ui.FamAppearance
import works.nessie.family.ui.FamNotice
import works.nessie.family.ui.FamNoticeTone
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamSpace
import works.nessie.family.ui.FamText
import works.nessie.family.ui.FamType
import works.nessie.family.ui.FamView
import works.nessie.family.ui.LocalFamPalette
import works.nessie.family.ui.style
import works.nessie.family.ui.theme
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieSpinner
import works.nessie.ui.NessieTextField

/** From here the page has room for a wider margin. */
private const val WIDE_MARGIN_FROM = 700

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
 * What the app's activity gives the family's screens: where Nessie is, the signed-in account, the
 * window's bars, and the browser, for the one step that is a web page: signing in, or consenting to
 * connect an account.
 */
internal class FamilyHost(
    context: Context,
    val endpoint: HttpUrl,
    private val scope: CoroutineScope,
    store: FamilyCredentialStore = FamilyCredentialStore.keystore(context, "session"),
    private val activity: () -> Activity?,
) {
    private val browse = { page: Uri -> activity()?.browse(page) == true }
    val account = FamilyAccount(endpoint, store, FamilyCredentialStore.keystore(context, "sign-in"), scope, browse)
    val transport = FamilyTransport(context.applicationContext, endpoint) { account.token }

    init { NativeReadCache.shared.configureDiskRoot(File(context.noBackupFilesDir, "nessie-read-cache-v1")) }

    /** The requests one screen makes, with what it reads kept under its person and family. */
    fun requests(route: PageRoute): PageRequest = { options, receive -> transport.request(route, options, receive) }

    /** A family address the system opened the app with, until the shell takes it. */
    var link by mutableStateOf<String?>(null)
    var device by mutableStateOf<FamilyDevice?>(null)
    var onSession: (Boolean) -> Unit = {}

    /** The clock and the gesture bar stand on the page itself, so they take its ink. */
    fun inkBars(dark: Boolean) {
        val window = activity()?.window ?: return
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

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
    val palette = FamilyAppearance.palette(dark)
    val values = remember(palette, language) { FamilyAppearance.values(palette, language) }
    // Everybody's colour, by the name they are shown under, once it has been read.
    var people by remember(account.generation) { mutableStateOf(emptyMap<String, FamPersonColour>()) }
    val isWide = LocalConfiguration.current.screenWidthDp >= WIDE_MARGIN_FROM
    val theme = remember(palette, people, isWide) {
        palette.theme(people = people.mapValues { it.value.ink(palette) }, isWide = isWide)
    }
    LaunchedEffect(signedIn) { host.onSession(signedIn) }
    LaunchedEffect(host, dark) { host.inkBars(dark) }
    // A family made a moment ago starts with its first steps.
    LaunchedEffect(account.generation) {
        if (signedIn && account.takeNewFamily()) host.link = FamilyPaths.SETUP
    }
    PagesTheme(words, values, theme) {
        FamAppearance(palette, if (signedIn) viewer.presentation.view else FamView.GrownUp) {
            Box(Modifier.fillMaxSize().background(palette.page).semantics { testTagsAsResourceId = true }) {
                if (signedIn) {
                    // The person, their family, how it is drawn for them and the language it speaks:
                    // a change in any of them is a different app.
                    key(account.generation, viewer.presentation, viewer.parent, language) {
                        FamilyShell(host, words, viewer) { people = it }
                    }
                } else {
                    FamilyWelcome(account, words)
                }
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
    val palette = LocalFamPalette.current
    BoxWithConstraints(
        Modifier.fillMaxSize().testTag("family.welcome").windowInsetsPadding(WindowInsets.safeDrawing),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight)
                .padding(horizontal = FamSpace.page + FamSpace.tight, vertical = FamSpace.section),
            verticalArrangement = Arrangement.spacedBy(FamSpace.section),
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(FamSpace.inner),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                familyArt("mark")?.let { Image(it, contentDescription = null, Modifier.size(36.dp)) }
                FamText(fam("signIn.brand"), FamType.Section)
            }
            Spacer(Modifier.weight(1f))
            BasicText(
                fam("signIn.headlines.%02d".format(headline)), Modifier.semantics { heading() },
                style = FamType.Title.style.copy(color = palette.ink, fontSize = 36.sp, lineHeight = 43.sp),
            )
            Column(verticalArrangement = Arrangement.spacedBy(FamSpace.pad)) {
                account.problem?.let {
                    FamNotice(
                        fam("app.signIn.problem.${it.key}"), icon = NessieIconName.Warning, tone = FamNoticeTone.Danger)
                }
                when (account.phase) {
                    FamilyAccount.Phase.Starting, FamilyAccount.Phase.SignedIn ->
                        NessieSpinner(label = fam("app.starting"))
                    FamilyAccount.Phase.SignedOut, FamilyAccount.Phase.SigningIn -> {
                        NessieButton(
                            fam("app.signIn.button"), onClick = { account.signIn() },
                            modifier = Modifier.testTag("family.sign-in"), variant = NessieButtonVariant.Primary,
                            fullWidth = true, isLoading = account.phase == FamilyAccount.Phase.SigningIn,
                        )
                        FamText(fam("app.signIn.note"), FamType.Note, colour = palette.inkMuted)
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
