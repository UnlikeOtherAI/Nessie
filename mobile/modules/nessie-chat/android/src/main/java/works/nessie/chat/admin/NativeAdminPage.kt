package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.os.SystemClock
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.runtime.key
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

/** A person's own settings have one screen and two addresses, in Admin and in Your settings. */
internal fun PageSession.showsPersonalSettings(vararg names: String) =
    names.any { uri.path == "/admin/personal/$it" || uri.path == "/settings/$it" }

/** The route owns the translated screen data and the set of currently available actions. */
@Composable
internal fun NativeAdminPage(session: PageSession) {
    val drafts = remember(session.route.owner) { mutableStateMapOf<String, String>() }
    val snapshot = session.route.adminScreen
    val screen = snapshot?.obj("screen")
    val title = screen?.text("title") ?: session.copy("Loading…")
    val catalog = screen?.text("sessionView") == "catalog" &&
        session.uri.pathSegments == listOf("admin", "computers", "sessions")
    val actions = rememberActions()
    when (screen?.text("sessionView")) {
        "detail" -> {
            val parts = session.uri.pathSegments
            if (parts.size == 5 && parts.take(2) == listOf("admin", "computers") && parts[3] == "sessions") {
                ComputerSessionViewer(session, parts[2], parts[4])
                return
            }
        }
    }
    // What the controller last published, read again after each answer: a pull waits for a newer screen.
    val revision = rememberUpdatedState(snapshot?.optInt("revision") ?: 0)
    NessieScreen(topBar = {
        PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
    }, onRefresh = {
        // The web's pull to refresh reads the page again (`PhoneNavigationLayer`): what the page draws itself,
        // then what its controller reads, which answers with a newer screen.
        if (catalog) actions.refresh()
        if (snapshot != null) {
            val before = revision.value
            session.emit("refresh")
            // A controller that does not answer must not leave the person holding the list.
            val deadline = SystemClock.elapsedRealtime() + 15_000
            while (session.active() && revision.value <= before && SystemClock.elapsedRealtime() < deadline) {
                delay(40)
            }
        }
    }) {
        // Why access is held, said on Credits and billing, the one place a manager may still open while it is
        // (`BillingAccessNotice` on the web). What it says comes with the colours.
        if (session.uri.path?.startsWith("/admin/billing") == true) {
            val sent = LocalPagePalette.current["billingHold"]
            val held = remember(session.copy, sent) { BillingNotice.read(session, sent) }
            if (held != null) NessieNotice(held.body, title = held.title, tone = NessieTone.Warning)
        }
        if (snapshot == null || screen == null) {
            NessieSpinner()
        } else {
            val revision = snapshot.optInt("revision")
            val sheet = screen.optJSONObject("sheet")
            val active = (sheet ?: screen).rows("items")
            LaunchedEffect(sheet != null) {
                drafts.keys.retainAll(screen.rows("items").map { it.id }.toSet())
            }
            // A local function reference compares equal across recompositions even when its
            // captured command table changed. Give callbacks the identity of this snapshot.
            val send = remember(session, revision) { AdminCommands(session, revision, active, drafts) }
            LaunchedEffect(send) {
                val secure = active.filter { it.text("kind") == "secret" }.map { "secure:" + it.id }.toSet()
                val forms = (screen.rows("items") + active).filter { it.has("form") }.map { it.id }
                drafts.keys.retainAll(secure + forms)
                // Reconcile a keystroke sent during a revision change.
                active.firstOrNull { item ->
                    item.has("form") && item.has("value") && item.optInt("run") > 0 &&
                        drafts.containsKey(item.id) && drafts[item.id] != item.text("value")
                }?.let { send(it.optInt("run")) }
            }
            if (catalog) {
                actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
                DevCatalog(session, actions)
            }
            screen.rows("items").forEach { item ->
                key(item.id) { AdminControl(item, drafts, send) }
            }
            if (sheet != null) {
                val uploading = remember(session.route.owner) { mutableStateOf(false) }
                NessieSheet(sheet.text("title"), true, { if (!uploading.value) send(sheet.optInt("close")) }) {
                    sheet.rows("items").forEach { item ->
                        key(item.id) {
                            if (item.text("kind") == "templateUpload") {
                                AdminTemplateUpload(session, item, uploading) { send.imported(item, it) }
                            } else if (item.text("kind") in listOf("newsImage", "signatureImage")) {
                                AdminImagePicker(session, item, uploading) { send.imported(item, it) }
                            } else if (item.text("kind") in listOf("smsEvidence", "teamAvatar", "profileAvatar", "themeArchive", "workflowFile")) {
                                AdminDocumentPicker(session, item, uploading) { send.imported(item, it) }
                            } else if (item.text("kind") == "webhookSecret") {
                                AdminWebhookSecret(session, item, uploading)
                            } else if (item.text("kind") == "keyReveal") {
                                AdminKeyReveal(session, item)
                            } else if (item.text("kind") == "pushUpload") {
                                AdminPushUpload(session, item, uploading) { send(item.optInt("run")) }
                            } else if (item.text("kind") == "browserSetup") {
                                AdminBrowserSetup(session, item, uploading) { send(item.optInt("run")) }
                            } else if (!uploading.value || item.text("kind") != "button") {
                                AdminControl(item, drafts, send)
                            }
                        }
                    }
                }
            }
        }
    }
}

private class AdminCommands(
    val session: PageSession,
    private val revision: Int,
    private val items: List<JSONObject>,
    private val drafts: MutableMap<String, String>,
) {
    fun imported(item: JSONObject, receipt: JSONObject) {
        val command = item.optInt("run")
        if (command > 0) session.emit("admin", "$revision:$command:$receipt")
    }

    fun colour(command: Int, value: String) {
        if (command > 0) session.emit("admin", "$revision:$command:$value")
    }

    operator fun invoke(command: Int, clock: Date? = null) {
        if (command <= 0) return
        val source = items.find { it.has("form") && it.optInt("run") == command }
        val form = source?.text("form")
        val payload = when {
            clock != null -> ":${clock.time}"
            form == null -> ""
            else -> {
                val values = JSONObject()
                items.filter { it.text("form") == form }.forEach {
                    if (it.text("kind") == "secret" && source.text("kind") == "submit") {
                        values.put(it.id, drafts.remove("secure:" + it.id).orEmpty())
                    } else if (it.has("value")) {
                        values.put(it.id, drafts[it.id] ?: it.text("value"))
                    }
                }
                ":$values"
            }
        }
        session.emit("admin", "$revision:$command$payload")
    }
}

@Composable
private fun AdminControl(item: JSONObject, drafts: MutableMap<String, String>, send: AdminCommands) {
    val label = item.text("label")
    val detail = item.text("detail").ifEmpty { null }
    val choices = item.rows("choices")
    val selected = item.text("selected")
    val run = item.optInt("run")
    val danger = item.optBoolean("danger")
    val select: (String) -> Unit = { id ->
        if (selected != id) choices.find { it.id == id }?.let { send(it.optInt("run")) }
    }
    when (item.text("kind")) {
        "row" -> Row(verticalAlignment = Alignment.CenterVertically) {
            val portrait = item.text("portrait")
            val drawing = item.optJSONObject("drawing")
            val mark = NessieMarkName.entries.find { it.name.equals(item.text("mark"), ignoreCase = true) }
            val picture = if (drawing != null) rememberAdminDrawing(drawing) else if (portrait.startsWith("/api/")) {
                val pictures = remember(send.session) { TranscriptPictures(send.session) }
                menuPicture(rememberPersonPicture(pictures, listOf(portrait)))
            } else if ((send.session.showsPersonalSettings("appearance") ||
                    send.session.uri.path == "/admin/organisation") && portrait.length < 200_000 &&
                portrait.startsWith("data:image/png;base64,")) menuPicture(portrait) else null
            NessieListRow(
                label, Modifier.weight(1f), subtitle = detail.takeUnless { item.has("diff") },
                meta = item.text("meta").ifEmpty { null },
                leading = if (mark != null) NessieRowLeading.Mark(mark)
                else if (item.optBoolean("avatar")) NessieRowLeading.Avatar(label, image = picture) else null,
                destructive = danger,
                accessory = when {
                    item.has("checked") -> NessieRowAccessory.Check.takeIf { item.optBoolean("checked") }
                    run > 0 -> NessieRowAccessory.Chevron
                    else -> null
                },
                titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE,
                onClick = if (run > 0) ({ send(run) }) else null,
            )
            if (choices.isNotEmpty()) NessieMoreButton(listOf(choices.map { option ->
                NessieMenuItem(option.text("label"), destructive = option.optBoolean("danger")) {
                    send(option.optInt("run"))
                }
            }))
        }
        "imagePreview" -> if (item.has("drawing")) {
            rememberAdminDrawing(item.obj("drawing"))?.let { picture ->
                NessiePageMargin {
                    NessieAvatar(label, image = picture, size = NessieAvatarSize.Xxl, shape = NessieAvatarShape.Tile)
                }
            }
        } else if ((send.session.uri.path?.startsWith("/admin/agents/") == true ||
                send.session.showsPersonalSettings("profile", "appearance") ||
                send.session.uri.path in listOf("/admin/organisation", "/admin/finance"))
            && item.text("value").length < 200_000) {
            NessiePageMargin {
                NessieAvatar(label, image = menuPicture("data:image/png;base64," + item.text("value")),
                    size = NessieAvatarSize.Xxl, shape = NessieAvatarShape.Tile)
            }
        }
        "mailBody" -> NessiePageMargin {
            val html = item.text("html")
            if (html.isEmpty()) PlainMailReading(send.session, item.text("value"), onCompose = null)
            else MailReading(send.session, html, item.id, blocked = detail != null, onCompose = null)
        }
        "mailFile" -> NessiePageMargin {
            val id = item.text("fileId")
            if (runCatching { java.util.UUID.fromString(id).toString() }.getOrNull() == id.lowercase()) {
                val actions = rememberActions()
                val save = rememberMailFileSaver(send.session, actions)
                PageAttachment(send.session, actions, label, "/api/attachments/$id", item.text("mime"), save,
                    sizeBytes = item.optLong("sizeBytes", -1))
                actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            }
        }
        "workflowCanvas" -> NessiePageMargin { AdminWorkflowCanvas(item) { send.imported(item, it) } }
        "markdown" -> NessiePageMargin { TranscriptText(send.session, item.text("value")) }
        "message" -> {
            val context = LocalContext.current
            val value = item.text("value")
            NessieMessageRow(
                label, item.text("meta"),
                { NessieAvatar(label, icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile) },
                text = value,
                menu = listOf(listOf(NessieMenuItem(item.text("copy")) {
                    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(
                        ClipData.newPlainText(label, value),
                    )
                })),
            )
        }
        "switchRow" -> NessieSwitchRow(
            label, item.optBoolean("checked"), { if (it != item.optBoolean("checked")) send(run) },
            detail = detail, lockedReason = if (run == 0) detail.orEmpty() else null,
        )
        "colour" -> NessiePageMargin {
            NessieColorPicker(label, item.text("value"), { send.colour(run, it) },
                enabled = !item.optBoolean("disabled"))
        }
        "clock" -> NessiePageMargin {
            val value = item.text("value").toLongOrNull() ?: return@NessiePageMargin
            NessieDateField(label, Date(value), { send(run, it) },
                mode = if (item.optBoolean("dateOnly")) NessieDateMode.Date else NessieDateMode.Time)
        }
        "toggle" -> NessieSwitchRow(
            label, (drafts[item.id] ?: item.text("value")).toBoolean(), {
                if (!item.optBoolean("disabled")) {
                    drafts[item.id] = it.toString()
                    send(run)
                }
            },
            detail = detail, lockedReason = if (item.optBoolean("disabled")) detail.orEmpty() else null,
        )
        "time", "dateTime" -> NessiePageMargin {
            val value = (drafts[item.id] ?: item.text("value")).toLongOrNull() ?: return@NessiePageMargin
            NessieDateField(
                label, Date(value), {
                    if (!item.optBoolean("disabled")) {
                        drafts[item.id] = it.time.toString()
                        send(run)
                    }
                },
                mode = if (item.text("kind") == "time") NessieDateMode.Time else NessieDateMode.DateTime,
            )
        }
        "field", "area", "secret" -> NessiePageMargin {
            val secure = item.text("kind") == "secret"
            val fieldKey = if (secure) "secure:" + item.id else item.id
            val error = item.text("error").ifEmpty { null }
            val value = drafts[fieldKey] ?: item.text("value")
            val edit: (String) -> Unit = { next ->
                if (!item.optBoolean("disabled") && next.length <= item.optInt("limit", Int.MAX_VALUE)) {
                    drafts[fieldKey] = next
                    send(item.optInt("run"))
                }
            }
            val enabled = !item.optBoolean("disabled")
            val area = item.text("kind") == "area"
            if (area && item.optBoolean("richText") && enabled) {
                EmailBodyEditor(send.session, label, value, change = edit)
            } else {
                val keyboard = when {
                    item.optBoolean("verbatim") || secure ->
                        KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)
                    area -> KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
                    else -> KeyboardOptions.Default
                }
                if (secure) SecretOnScreen(value.isNotEmpty())
                NessieFormField(label, isRequired = item.optBoolean("required"), help = detail, error = error) {
                    if (area) {
                        NessieTextArea(value, edit, item.text("placeholder"), hasError = error != null,
                            enabled = enabled, keyboardOptions = keyboard)
                    } else {
                        NessieTextField(value, edit, item.text("placeholder"), isSecure = secure,
                            hasError = error != null, enabled = enabled, keyboardOptions = keyboard)
                    }
                }
            }
        }
        "code" -> NessiePageMargin {
            val context = LocalContext.current
            val value = item.text("value")
            val copied = remember(value) { mutableStateOf(false) }
            SecretOnScreen(item.optBoolean("sensitive"))
            LaunchedEffect(copied.value) {
                if (copied.value) {
                    delay(2000)
                    copied.value = false
                }
            }
            NessieFormField(label) {
                if (item.has("diff")) AdminTextDiff(send.session, item.rows("diff")) else NessieCodeBlock(value)
                NessieButton(item.text(if (copied.value) "copied" else "copy"), {
                    if (item.optBoolean("sensitive")) {
                        copied.value = SecretClipboard.copy(context, value, SecretClipboard.CARRY_SECONDS)
                    } else context.getSystemService(ClipboardManager::class.java)?.let {
                        it.setPrimaryClip(ClipData.newPlainText(label, value))
                        copied.value = true
                    }
                }, variant = NessieButtonVariant.Secondary)
            }
        }
        "button", "submit" -> NessiePageMargin {
            NessieButton(
                label, { send(run) }, destructive = danger, fullWidth = true, enabled = !item.optBoolean("disabled"),
                variant = when {
                    !item.optBoolean("primary") -> NessieButtonVariant.Secondary
                    danger -> NessieButtonVariant.Tinted
                    else -> NessieButtonVariant.Primary
                },
            )
        }
        "empty" -> NessieEmptyState(label, message = detail)
        "notice" -> NessiePageMargin {
            NessieNotice(label, tone = when (item.text("tone")) {
                "warning" -> NessieTone.Warning
                "danger" -> NessieTone.Danger
                "success" -> NessieTone.Success
                else -> NessieTone.Info
            })
        }
        "loading" -> NessieSpinner(label = label.ifEmpty { null })
        "tabs" -> NessieTabStrip(selected, select, choices.map { NessieTab(it.id, it.text("label")) })
        "chips" -> NessieChipStrip {
            choices.forEach { option ->
                NessieChip(option.text("label"), isSelected = selected == option.id, onClick = { select(option.id) })
            }
        }
        "select" -> NessiePageMargin {
            NessieFormField(label) {
                NessieSelect(label, selected, select, choices.map { NessieOption(it.id, it.text("label")) })
            }
        }
        "pager" -> NessiePager(
            item.optInt("page"), item.has("next"), { send(item.optInt("previous")) },
            { send(item.optInt("next")) }, pageCount = item.optInt("pageCount"),
        )
    }
    // A row whose text changed opens to the comparison under it.
    if (item.text("kind") == "row" && item.has("diff")) {
        NessiePageMargin { AdminTextDiff(send.session, item.rows("diff")) }
    }
}
