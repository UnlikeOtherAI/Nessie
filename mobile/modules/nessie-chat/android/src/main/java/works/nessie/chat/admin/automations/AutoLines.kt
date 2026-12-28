package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import kotlinx.coroutines.delay
import works.nessie.ui.*
import java.text.NumberFormat
import java.util.Date

/** One choice of a select, a tab strip or a row's menu. */
internal class AutoChoice(val id: String, val label: String, val danger: Boolean = false, val run: () -> Unit = {})

/** One line of an Automations screen. */
internal class AutoItem(val id: String, val draw: @Composable () -> Unit)

/** What an Automations screen shows over itself. A [locked] sheet is writing and stays until the answer is in. */
internal class AutoSheet(
    val title: String, val locked: Boolean = false, val close: () -> Unit, val content: @Composable () -> Unit,
)

/** The lines of a screen, stated in order and drawn with the design system. */
internal class AutoLines(val session: AdminSession) {
    val all = mutableListOf<AutoItem>()

    // MARK: Words

    fun adminText(key: String, vararg values: Pair<String, Any?>): String = session.adminText(key, *values)

    /** A sentence with a number in it, in the form the language gives that number. */
    fun adminCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
        val words = arrayOf(*values, "count" to numeral(count))
        val form = tablesPluralForm(count, session.page.copy.locale.language)
        for (name in listOf(key + "_" + form, key + "_other")) {
            val text = session.adminText(name, *words)
            if (text != name) return text
        }
        return session.adminText(key, *words)
    }

    fun numeral(count: Int): String = NumberFormat.getIntegerInstance(session.page.copy.locale).format(count)

    /** A word named by a value the server sent, or the value itself where no word exists. */
    fun word(key: String, fallback: String): String = session.adminText(key).let { if (it == key) fallback else it }

    fun stamp(raw: String): String = if (raw.isEmpty()) "—" else TriggerFacts.stamp(raw, session.page.triggerSpeech())

    /** "in 5 min", "3 h ago", or the moment itself when it does not read as one. */
    fun relative(raw: String): String = TriggerFacts.relative(raw, Date(), session.page.triggerSpeech()) ?: stamp(raw)

    // MARK: Lines

    fun custom(id: String, draw: @Composable () -> Unit) {
        all += AutoItem(id, draw)
    }

    fun row(
        id: String, label: String, detail: String? = null, meta: String? = null, menu: List<AutoChoice> = emptyList(),
        run: (() -> Unit)? = null,
    ) = custom(id) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                NessieListRow(
                    label, subtitle = Auto.filled(detail), meta = Auto.filled(meta),
                    accessory = if (run == null) null else NessieRowAccessory.Chevron,
                    titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE, onClick = run,
                )
            }
            if (menu.isNotEmpty()) {
                NessieMoreButton(listOf(menu.map { choice ->
                    NessieMenuItem(choice.label, destructive = choice.danger, id = choice.id, onClick = choice.run)
                }))
            }
        }
    }

    fun heading(id: String, label: String, detail: String? = null) = custom(id) {
        Column {
            NessieSectionHeader(label)
            Auto.filled(detail)?.let { text -> NessiePageMargin { NessieNotice(text) } }
        }
    }

    fun notice(id: String, label: String, tone: NessieTone = NessieTone.Info) = custom(id) {
        NessiePageMargin { NessieNotice(label, tone = tone) }
    }

    fun button(
        id: String, label: String, primary: Boolean = false, danger: Boolean = false, disabled: Boolean = false,
        run: () -> Unit,
    ) = custom(id) {
        NessiePageMargin {
            NessieButton(
                label, run, fullWidth = true, destructive = danger, enabled = !disabled,
                variant = when {
                    !primary -> NessieButtonVariant.Secondary
                    danger -> NessieButtonVariant.Tinted
                    else -> NessieButtonVariant.Primary
                },
            )
        }
    }

    /** A typed value. A [verbatim] one is never capitalised or corrected: addresses, codes, JSON. */
    fun field(
        id: String, label: String, value: String, area: Boolean = false, placeholder: String = "",
        detail: String? = null, error: String? = null, required: Boolean = false, disabled: Boolean = false,
        limit: Int = Int.MAX_VALUE, verbatim: Boolean = false, change: (String) -> Unit,
    ) = custom(id) {
        val typed = { next: String -> if (!disabled && next != value && next.length <= limit) change(next) }
        val keyboard = if (verbatim) {
            KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)
        } else {
            KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
        }
        NessiePageMargin {
            NessieFormField(label, isRequired = required, help = Auto.filled(detail), error = error) {
                if (area) {
                    NessieTextArea(
                        value, typed, placeholder, hasError = error != null, enabled = !disabled,
                        keyboardOptions = keyboard)
                } else {
                    NessieTextField(
                        value, typed, placeholder, hasError = error != null, enabled = !disabled,
                        keyboardOptions = keyboard)
                }
            }
        }
    }

    /** A value nobody may read off the screen or keep. */
    fun secret(
        id: String, label: String, value: String, detail: String? = null, error: String? = null,
        change: (String) -> Unit,
    ) = custom(id) {
        SecretOnScreen(value.isNotEmpty())
        NessiePageMargin {
            NessieFormField(label, isRequired = true, help = Auto.filled(detail), error = error) {
                NessieTextField(
                    value, change, "", isSecure = true, hasError = error != null,
                    keyboardOptions = KeyboardOptions(
                        capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false))
            }
        }
    }

    /** A select; with nothing to choose it is a row that says so. */
    fun select(
        id: String, label: String, selected: String, options: List<Pair<String, String>>, empty: String = "",
        disabled: Boolean = false, choose: (String) -> Unit,
    ) {
        if (options.isEmpty()) return row(id, label, empty)
        custom(id) {
            NessiePageMargin {
                NessieFormField(label) {
                    NessieSelect(
                        label, selected, { next -> if (!disabled && next != selected) choose(next) },
                        options.map { (value, title) -> NessieOption(value, title) }, enabled = !disabled)
                }
            }
        }
    }

    /** A switch; without a command it shows its state and cannot be moved. */
    fun toggle(id: String, label: String, isOn: Boolean, detail: String? = null, run: (() -> Unit)?) = custom(id) {
        if (run != null) {
            NessieSwitchRow(label, isOn, { next -> if (next != isOn) run() }, detail = Auto.filled(detail))
        } else {
            NessieSwitchRow(label, isOn, {}, lockedReason = detail.orEmpty())
        }
    }

    fun date(id: String, label: String, value: Date, change: (Date) -> Unit) = custom(id) {
        NessiePageMargin {
            NessieDateField(
                label, value, change, mode = NessieDateMode.DateTime, locale = session.page.copy.locale)
        }
    }

    fun code(id: String, label: String, value: String) = custom(id) { AutoCopyField(session, label, value) }

    fun tabs(id: String, selected: String, options: List<AutoChoice>) = custom(id) {
        NessieTabStrip(
            selected, { next -> if (next != selected) options.firstOrNull { it.id == next }?.run?.invoke() },
            options.map { NessieTab(it.id, it.label) })
    }

    fun empty(id: String, label: String, detail: String? = null) = custom(id) {
        NessieEmptyState(label, message = detail)
    }

    fun loading(id: String, label: String? = null) = custom(id) {
        NessieSpinner(label = label ?: session.adminText("common.loading"))
    }
}

internal fun AdminSession.autoLines(build: AutoLines.() -> Unit): List<AutoItem> = AutoLines(this).apply(build).all

/** A sheet whose content is lines. */
internal fun AdminSession.autoSheet(
    title: String, locked: Boolean = false, close: () -> Unit, build: AutoLines.() -> Unit,
): AutoSheet = AutoSheet(title, locked, close) { AutoItems(autoLines(build)) }

@Composable
internal fun AutoItems(items: List<AutoItem>) {
    items.forEach { item -> key(item.id) { item.draw() } }
}

/** An Automations screen: its lines, and the sheet over them. */
@Composable
internal fun AutoScreen(
    session: AdminSession, title: String, sheet: AutoSheet? = null, refresh: (suspend () -> Unit)? = null,
    build: AutoLines.() -> Unit,
) {
    val items = session.autoLines(build)
    AdminScreen(session.page, title, onRefresh = refresh) { AutoItems(items) }
    if (sheet != null) {
        key(sheet.title) {
            NessieSheet(sheet.title, true, { if (!sheet.locked) sheet.close() }) { sheet.content() }
        }
    }
}

/** A value to take elsewhere, with Copy under it. */
@Composable
private fun AutoCopyField(session: AdminSession, label: String, value: String) {
    val context = LocalContext.current
    var copied by remember(value) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
    NessiePageMargin {
        NessieFormField(label) {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieCodeBlock(value)
                NessieButton(
                    if (copied) session.adminText("common.copied") else session.adminText("common.copy"),
                    {
                        copyText(context, label, value)
                        copied = true
                    },
                )
            }
        }
    }
}
