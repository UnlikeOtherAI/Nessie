package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** What the organisation is asked to keep: a palette, or none. */
private class OrgThemeWrite(val theme: OrgTheme?)

/** The palette saves as it is picked: whole, once it has rested a moment, and only while it passes the checks. */
private class OrgThemeKeeper(private val session: AdminSession, private val scope: CoroutineScope, held: OrgTheme?) {
    var saved by mutableStateOf(held)
        private set
    var draft by mutableStateOf(held ?: OrgTheme.starting)
        private set
    var state by mutableStateOf(NessieSaveState.Idle)
        private set
    var refusal by mutableStateOf<String?>(null)
        private set
    private var pending: OrgThemeWrite? = null
    private var failed: OrgThemeWrite? = null
    private var work: Job? = null
    private var sending = false

    fun update(next: OrgTheme) {
        draft = next
        refusal = null
        if (OrgThemeResult(next).valid) send(OrgThemeWrite(next), 800)
    }

    fun remove() = send(OrgThemeWrite(null), 0)

    fun retry() {
        val write = failed ?: return
        write.theme?.let { draft = it }
        send(write, 0)
    }

    private fun send(write: OrgThemeWrite, rest: Long) {
        refusal = null
        pending = write
        if (sending) return
        work?.cancel()
        work = scope.launch {
            delay(rest)
            flush()
        }
    }

    private suspend fun flush() {
        sending = true
        try {
            while (true) {
                val write = pending ?: break
                pending = null
                state = NessieSaveState.Saving
                store(write)
            }
        } finally {
            sending = false
        }
    }

    private suspend fun store(write: OrgThemeWrite) {
        try {
            session.patch("/api/v1/identity/organizations/current", orgBody("theme" to write.theme?.body))
            saved = write.theme
            failed = null
            if (write.theme == null && pending == null) draft = OrgTheme.starting
            state = NessieSaveState.Saved
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            state = NessieSaveState.Failed
            failed = write
            refusal = session.orgMessage(error,
                if (write.theme == null) session.adminText("settings.organization.themeRemoveFailed")
                else session.adminText("settings.organization.themeSaveFailed"))
            // The fields go back to what the organisation holds.
            if (pending == null) draft = saved ?: OrgTheme.starting
        }
    }
}

private enum class OrgColour { Accent, Surface, Sidebar }

private fun OrgColour.title(session: AdminSession) = when (this) {
    OrgColour.Accent -> session.adminText("settings.organization.accent")
    OrgColour.Surface -> session.adminText("settings.organization.background")
    OrgColour.Sidebar -> session.adminText("settings.organization.sidebar")
}

private fun OrgColour.help(session: AdminSession) = when (this) {
    OrgColour.Accent -> session.adminText("settings.organization.accentHelp")
    OrgColour.Surface -> session.adminText("settings.organization.backgroundHelp")
    OrgColour.Sidebar -> session.adminText("settings.organization.sidebarHelp")
}

/** An organisation's own colours, offered to everyone in it as a theme. */
@Composable
internal fun OrgColours(session: AdminSession, organization: JSONObject) {
    val scope = rememberCoroutineScope()
    val keeper = remember { OrgThemeKeeper(session, scope, OrgTheme.of(organization.obj("theme"))) }
    var editing by remember { mutableStateOf<OrgColour?>(null) }
    var value by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }
    val theme = keeper.draft
    val result = remember(theme) { OrgThemeResult(theme) }
    val derived = theme.sidebar == null
    val name = "organization" to organization.text("name")
    val edit = { colour: OrgColour, shown: String -> value = shown; editing = colour }
    NessieSection(title = session.adminText("settings.appearance.theme.title"),
        footer = session.adminText("settings.organization.themeDescription", name)) {
        Column(Modifier.padding(NessieSpace.s16)) {
            NessieFormField(session.adminText("settings.organization.appearance"),
                help = session.adminText("settings.organization.appearanceHelp")) {
                NessieSegmentedControl(session.adminText("settings.organization.appearance"), theme.dark,
                    { keeper.update(theme.copy(dark = it)) }, listOf(
                        NessieOption(false, session.adminText("settings.organization.light")),
                        NessieOption(true, session.adminText("settings.organization.dark"))))
            }
        }
        ColourRow(session, OrgColour.Accent, theme.accent, edit)
        ColourRow(session, OrgColour.Surface, theme.surface, edit)
        NessieSwitchRow(session.adminText("settings.organization.deriveSidebar"), derived,
            { keeper.update(theme.copy(sidebar = if (it) null else result.sidebar)) })
        ColourRow(session, OrgColour.Sidebar, result.sidebar, edit.takeIf { !derived })
    }
    if (keeper.saved == null) OrgNote(session.adminText("settings.organization.noTheme"))
    val refusal = keeper.refusal
    if (refusal != null) NessiePageMargin {
        NessieNotice(refusal, tone = NessieTone.Danger) {
            NessieButton(session.adminText("common.retry"), keeper::retry, variant = NessieButtonVariant.Plain,
                size = NessieButtonSize.Compact)
        }
    } else if (keeper.state != NessieSaveState.Idle && result.valid) {
        NessiePageMargin { NessieSaveStatus(keeper.state) }
    }
    ThemeChecks(session, theme, result)
    val remove = session.adminText("settings.organization.removeTheme")
    if (keeper.saved != null) OrgButton(remove, destructive = true,
        enabled = keeper.state != NessieSaveState.Saving) { removing = true }
    NessieConfirm(removing, session.adminText("settings.organization.removeThemeTitle"), remove,
        session.adminText("common.cancel"), onConfirm = { removing = false; keeper.remove() },
        onDismiss = { removing = false },
        message = session.adminText("settings.organization.removeThemeConfirmation", name))
    editing?.let { colour ->
        NessieSheet(colour.title(session), isPresented = true, onClose = { editing = null },
            confirm = NessieSheetAction(session.adminText("settings.organization.applyColour"), onClick = {
                val next = value.lowercase()
                keeper.update(when (colour) {
                    OrgColour.Accent -> theme.copy(accent = next)
                    OrgColour.Surface -> theme.copy(surface = next)
                    OrgColour.Sidebar -> theme.copy(sidebar = next)
                })
                editing = null
            })) {
            NessiePageMargin {
                NessieColorPicker(colour.title(session), value, { value = it })
                NessieText(colour.help(session), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
        }
    }
}

@Composable
private fun ColourRow(session: AdminSession, colour: OrgColour, shown: String, edit: ((OrgColour, String) -> Unit)?) =
    NessieListRow(colour.title(session), subtitle = colour.help(session),
        accessory = NessieRowAccessory.Value(shown), subtitleLines = 4,
        onClick = edit?.let { { it(colour, shown) } })

@Composable
private fun ThemeChecks(session: AdminSession, theme: OrgTheme, result: OrgThemeResult) {
    fun ratio(value: Double) = OrgFormat.number(session, value, 1)
    val passed = buildList {
        add(session.adminText("settings.organization.checks.text") to orgContrast(result.text, theme.surface))
        add(session.adminText("settings.organization.checks.secondaryText") to
            orgContrast(result.secondary, theme.surface))
        add(session.adminText("settings.organization.checks.link") to orgContrast(result.link, theme.surface))
        add(session.adminText("settings.organization.checks.button") to orgContrast(result.onAccent, theme.accent))
        if (result.checks.none { it.id == "accent-on-main" }) add(
            session.adminText("settings.organization.checks.accentMain") to orgContrast(theme.accent, theme.surface))
    }
    NessieSection(title = session.adminText("settings.organization.checks.title")) {
        for ((label, contrast) in passed) key(label) {
            NessieListRow(label, leading = NessieRowLeading.Icon(NessieIconName.CheckCircle, NessieTone.Success),
                accessory = NessieRowAccessory.Pill(ratio(contrast) + ":1", NessieTone.Success))
        }
        for (check in result.checks) key(check.id) {
            val tone = if (check.blocking) NessieTone.Danger else NessieTone.Warning
            val part = if (check.id != "surface-band") "detail" else if (theme.dark) "dark" else "light"
            NessieListRow(session.adminText("settings.organization.checks.${check.id}.label"),
                subtitle = session.adminText("settings.organization.checks.${check.id}.${part}",
                    "ratio" to check.ratio?.let(::ratio)),
                leading = NessieRowLeading.Icon(
                    if (check.blocking) NessieIconName.CircleAlert else NessieIconName.Warning, tone),
                accessory = NessieRowAccessory.Pill(check.ratio?.let { ratio(it) + ":1" }
                    ?: if (check.blocking) session.adminText("settings.organization.checks.blocked")
                    else session.adminText("settings.organization.checks.check"), tone), subtitleLines = 6)
        }
    }
}
