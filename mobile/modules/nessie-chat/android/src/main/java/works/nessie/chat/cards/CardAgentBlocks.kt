package works.nessie.chat

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** One block of an agent card, drawn from the closed block vocabulary. */
@Composable
internal fun AgentBlock(
    card: ConversationCard, block: JSONObject, value: Any?, enabled: Boolean, invalid: Boolean,
    secret: String, own: String, open: Boolean, answer: (() -> Unit)?,
    set: (Any) -> Unit, setSecret: (String) -> Unit, setOwn: (String) -> Unit,
    agent: String = "", secretProvided: Boolean = false,
) {
    val label = block.text("label")
    val t = card.t
    when (block.text("type")) {
        "text" -> CardProse(card.session, block.text("markdown"))
        "fields" -> block.rows("items").forEach {
            NessieListRow(title = it.text("label"), subtitle = it.cardScalar("value"))
        }
        "chips" -> {
            CardText(label)
            CardText(block.cardStrings("items").joinToString(" · "))
        }
        "details" -> {
            var expanded by remember { mutableStateOf(false) }
            NessieButton(block.text("summary"), onClick = { expanded = !expanded })
            if (expanded) block.rows("blocks").forEach { child ->
                AgentBlock(card, child, child.opt("default"), false, false, "", "", open, null, {}, {}, {})
            }
        }
        "link" -> CardLink(card.session, label, block.text("href"))
        "image" -> {
            val id = segment(block.text("attachmentId"))
            if (id.isNotBlank()) CardPicture(card, id, block.text("alt")) else CardText(block.text("alt"))
            CardText(block.text("caption"))
        }
        "diagram" -> CardPlanDiagram(card, block)
        "secret" -> {
            // A page delivery names the site before anything is typed for it.
            val destination = block.text("destinationLabel")
            val typedOnPage = block.text("delivery") == "page"
            CardText(if (typedOnPage) "$label · $destination" else label, NessieTextRole.BodyStrong)
            if (open) {
                SecretOnScreen(secret.isNotEmpty())
                NessieTextField(secret, setSecret, label, enabled = enabled, isSecure = true, hasError = invalid)
                CardText(when {
                    typedOnPage -> t("Goes straight into the password field on %1$@. %2$@ never sees it " +
                        "and it is not kept in this chat.", destination, agent)
                    block.text("help").isNotBlank() -> block.text("help")
                    else -> t("Stored securely in %1$@. %2$@ never sees it and it is not kept in this chat.",
                        destination, agent)
                })
            } else CardText(t(if (secretProvided) "Provided" else "Not provided"))
        }
        "choice" -> {
            CardText(label, NessieTextRole.BodyStrong)
            val selected = if (value is JSONArray) value.cardStrings() else listOfNotNull(value as? String)
            val multiple = block.text("mode") == "multiple"
            // Once it is settled, only what was chosen is left to read.
            block.rows("options").filter { open || it.text("value") in selected }.forEach { option ->
                val key = option.text("value")
                NessieChoiceRow(
                    title = option.text("label"), isSelected = key in selected,
                    detail = option.text("description").ifBlank { null },
                    kind = if (multiple) NessieChoiceKind.Multiple else NessieChoiceKind.Single,
                    // What is settled is read at full strength; only a question still open can be closed for now.
                    enabled = enabled || !open,
                    onClick = {
                        if (enabled) {
                            if (multiple) set(JSONArray(if (key in selected) selected - key else selected + key))
                            else {
                                setOwn("")
                                set(key)
                                answer?.invoke()
                            }
                        }
                    },
                )
            }
            if (!open) CardText(own)
            else if (enabled && block.opt("allowOwnAnswer") != false) {
                NessieTextField(own, setOwn, t("Your own answer"), maxLength = 500)
                if (answer != null && own.isNotBlank()) NessieButton(t("Send"), onClick = answer)
            }
        }
        "input" -> {
            val input = block.text("input")
            val text = when (value) {
                is JSONArray -> value.cardStrings().joinToString(", ")
                null -> ""
                else -> value.toString()
            }
            when (input) {
                "checkbox" -> NessieSwitchRow(title = label, value = value == true, onChange = { set(it) },
                    lockedReason = if (enabled) null else label)
                "select" -> {
                    CardText(label)
                    block.rows("options").forEach { option ->
                        NessieChoiceRow(title = option.text("label"), isSelected = option.opt("value") == value,
                            onClick = { option.opt("value")?.let(set) }, enabled = enabled)
                    }
                }
                "date" -> CardDay(t, label, text, enabled) { set(it) }
                "textarea" -> {
                    CardText(label)
                    NessieTextArea(text, { set(it) }, block.text("placeholder").ifBlank { label },
                        enabled = enabled, hasError = invalid)
                }
                else -> NessieTextField(text, { set(it) }, label, enabled = enabled, hasError = invalid,
                    maxLength = block.optInt("maxLength", 500).coerceAtLeast(1),
                    keyboardOptions = if (input == "number") KeyboardOptions(keyboardType = KeyboardType.Decimal)
                        else KeyboardOptions.Default)
            }
            CardText(block.text("help"))
        }
    }
    if (invalid) NessieNotice(t("Check this field."), tone = NessieTone.Danger)
}

/** The picture itself; where it cannot be drawn it can still be saved. */
@Composable
private fun CardPicture(card: ConversationCard, id: String, alt: String) {
    val context = LocalContext.current
    var picture by remember(card.session.route.owner, id) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(card.session.route.owner, id) { mutableStateOf(false) }
    LaunchedEffect(card.session.route.owner, id) {
        picture = try {
            card.session.previewAttachment("/api/attachments/$id/thumbnail", context.cacheDir, 5_000_000) { file ->
                withContext(Dispatchers.IO) { BitmapFactory.decodeFile(file.path)?.asImageBitmap() }
            }
        } catch (_: IOException) { null }
        failed = picture == null
    }
    val shown = picture
    if (shown != null) {
        Image(shown, contentDescription = alt, Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth)
    } else if (failed) {
        val actions = rememberActions()
        val name = alt.ifBlank { card.t("Open") }
        CardDownload(card, actions, name, "/api/attachments/$id", name)
        actions.error?.let { NessieErrorState(it) }
    }
}

/** A day, written as `YYYY-MM-DD`; nothing is filled in until the person asks. */
@Composable
private fun CardDay(t: PageCopy, label: String, text: String, enabled: Boolean, set: (String) -> Unit) {
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false } }
    val day = tablePickedDay(text)
    if (day != null && enabled) LocalDateTimeRow(t, label, day, { set(format.format(it)) })
    else {
        CardText(label)
        if (enabled) NessieButton(t("Select"), onClick = { set(format.format(Date())) })
        else CardText(text)
    }
}
