package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val COLOUR_KEY = "person.colour"
private const val ADDRESS_KEY = "person.formOfAddress"
private const val SETUP_KEY = "person.firstRun"
private val FAMILY_COLOURS = listOf("orange", "blue", "green", "violet", "pink", "sun")

private class FamilyMeData(
    val account: JSONObject, val viewer: FamilyViewer, val colour: String, val address: String,
    val setupFinished: Boolean,
)

private suspend fun PageSession.familyMe(): FamilyMeData {
    val account = projObj("/api/auth/me")
    val keys = listOf(COLOUR_KEY, ADDRESS_KEY, SETUP_KEY).joinToString(",")
    val rows = projObj("/api/v1/workflows/settings/scoped?keys=$keys&scope=user").rows("settings")
    fun value(key: String) = rows.firstOrNull { it.text("key") == key }
    return FamilyMeData(
        account, familyViewer(), value(COLOUR_KEY)?.text("value").orEmpty(),
        value(ADDRESS_KEY)?.text("value").orEmpty(),
        familySetupFinished(account, value(SETUP_KEY)?.obj("value") ?: JSONObject()),
    )
}

private suspend fun PageSession.writeFamilySetting(key: String, value: Any) {
    exchange(
        "/api/v1/workflows/settings/scoped/$key", "PUT",
        JSONObject().put("locked", false).put("scope", "user").put("value", value))
}

/**
 * `/family/me` — how a person appears to the family and is spoken to, and their own email and
 * calendar (`admin/src/family/me/FamilyMePage.tsx`). Everyone has it, children included.
 */
@Composable
internal fun FamilyMePage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familyMe() }
    val data = read.value
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(
                session.famHome("me.title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        when {
            data == null && read.failed ->
                NessieErrorState(session.famHome("me.loadFailed"), onRetry = actions::refresh)
            data == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            else -> {
                NessiePageMargin {
                    NessieText(
                        session.famHome("me.subtitle"), role = NessieTextRole.Label,
                        color = NessieColorRole.InkMuted)
                }
                var colour by remember(data.colour) { mutableStateOf(data.colour) }
                FamilyColumns(
                    left = {
                        FamilyMePicture(session, data.account, colour, actions::refresh)
                        FamilyMeColour(session, colour) { colour = it }
                    },
                    right = {
                        FamilyMeAddress(session, data.address, actions::refresh)
                        FamilyMeLanguage(session)
                        if (!data.viewer.supervised) FamilyMeConnections(session, actions.version)
                        FamilyMeSetup(session, data.setupFinished)
                        FamilyMeAccount(session, data)
                    },
                )
            }
        }
    }
}

@Composable
private fun FamilyMeColour(session: PageSession, chosen: String, choose: (String) -> Unit) {
    val actions = rememberActions()
    val failure = session.famHome("me.colour.saveFailed")
    NessieSection(title = session.famHome("me.colour.title"), footer = session.famHome("me.colour.hint")) {
        FAMILY_COLOURS.forEach { colour ->
            FamilyColourMarked(listOf(colour)) {
                NessieChoiceRow(session.famHome("me.colour.names.$colour"), chosen == colour, {
                    if (chosen != colour && actions.busy == null) actions.submit("family-colour", failure) {
                        val before = chosen
                        choose(colour)
                        try {
                            session.writeFamilySetting(COLOUR_KEY, colour)
                        } catch (error: Exception) {
                            choose(before)
                            throw error
                        }
                    }
                })
            }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

@Composable
private fun FamilyMeAddress(session: PageSession, saved: String, changed: () -> Unit) {
    val actions = rememberActions()
    var address by remember(saved) { mutableStateOf(saved) }
    var done by remember { mutableStateOf(false) }
    val failure = session.famHome("me.address.saveFailed")
    NessieSection(title = session.famHome("me.address.title"), footer = session.famHome("me.address.hint")) {
        NessiePageMargin {
            NessieFormField(session.famHome("me.address.label")) {
                NessieTextField(
                    address, { address = it; done = false }, session.famHome("me.address.placeholder"),
                    maxLength = 60)
            }
        }
        NessiePageMargin {
            NessieButton(
                session.famHome("me.address.save"),
                {
                    actions.submit("family-address", failure) {
                        val next = address.trim()
                        session.writeFamilySetting(ADDRESS_KEY, next.ifEmpty { JSONObject.NULL })
                        address = next
                        done = true
                        changed()
                    }
                },
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy != null,
                enabled = actions.busy == null && address.trim() != saved,
            )
        }
        if (done) NessiePageMargin { NessieNotice(session.famHome("me.address.saved"), tone = NessieTone.Success) }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

/** The two languages the family speaks, each named in itself; any other reads as English. */
@Composable
private fun FamilyMeLanguage(session: PageSession) {
    val czech = session.copy.locale.language == "cs"
    NessieSection(title = session.famHome("me.language.title")) {
        NessieChoiceRow("English", !czech, { session.emit("language", "en-GB") })
        NessieChoiceRow("Čeština", czech, { session.emit("language", "cs") })
    }
}

@Composable
private fun FamilyMeSetup(session: PageSession, finished: Boolean) {
    NessieSection(title = session.famHome("setup.me.title")) {
        NessieListRow(
            session.famHome(if (finished) "setup.me.finished" else "setup.me.unfinished"), titleLines = 4)
        NessiePageMargin {
            NessieButton(
                session.famHome(if (finished) "setup.me.again" else "setup.me.finish"),
                { session.open(FamilyPaths.SETUP) },
                variant = if (finished) NessieButtonVariant.Secondary else NessieButtonVariant.Primary,
                fullWidth = true,
            )
        }
    }
}

/** Switching and signing out are the app's own: this screen only asks for them. */
@Composable
private fun FamilyMeAccount(session: PageSession, data: FamilyMeData) {
    var confirming by remember { mutableStateOf(false) }
    val invited = data.account.rows("uoaPendingInvites").any { it.text("interface") == "family" }
    NessieSection(title = session.famHome("me.account.title")) {
        if (session.route.teams.size > 1 || invited) {
            NessieListRow(
                data.viewer.teamName, leading = NessieRowLeading.Icon(NessieIconName.Team),
                accessory = NessieRowAccessory.Chevron, onClick = { session.emit("team-picker") })
        }
        if (data.viewer.presentation != FamilyPresentation.Young) {
            NessieListRow(
                session.famHome("shell.sections.help"), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(FamilyPaths.HELP) })
        }
        NessiePageMargin {
            NessieButton(
                session.famHome("me.account.signOut"), { confirming = true },
                variant = NessieButtonVariant.Plain, fullWidth = true)
        }
    }
    NessieConfirm(
        confirming, session.copy("Sign out of this account?"), session.famHome("me.account.signOut"),
        session.copy("Cancel"), { confirming = false; session.emit("logout") }, { confirming = false })
}
