package works.nessie.chat

import android.icu.text.DisplayContext
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import works.nessie.ui.*
import java.time.Duration
import java.time.Instant

/** The server's machine code for a refusal, or nothing for any other failure. */
internal val Exception.serverCode: String get() = (this as? PageFailure)?.detail?.text("code").orEmpty()

/** A refusal as a sentence in the person's language, never the server's own English. */
internal fun accountsRefusal(
    session: PageSession, error: Exception, codes: Map<String, String> = emptyMap(),
    fallback: String = "accounts.error",
) = clientsAccountsCopy(session, codes[error.serverCode] ?: fallback)

/** `key_one`, `key_few` or `key_other` for a count, in the language the app speaks. */
internal fun accountsCount(session: PageSession, key: String, count: Int): String {
    val few = session.copy.locale.language == "cs" && count in 2..4
    val form = if (count == 1) "_one" else if (few) "_few" else "_other"
    return clientsAccountsCopy(session, key + form, "count" to count)
}

/** "5 minutes ago", as the lists say when something last happened. */
internal fun accountsAgo(session: PageSession, iso: String): String {
    val moment = runCatching { Instant.parse(iso) }.getOrNull() ?: return ""
    val seconds = maxOf(0L, Duration.between(moment, Instant.now()).seconds)
    val format = RelativeDateTimeFormatter.getInstance(ULocale.forLocale(session.copy.locale), null,
        RelativeDateTimeFormatter.Style.SHORT, DisplayContext.CAPITALIZATION_NONE)
    val (amount, unit) = when {
        seconds < 60 -> seconds to RelativeDateTimeFormatter.RelativeUnit.SECONDS
        seconds < 3600 -> seconds / 60 to RelativeDateTimeFormatter.RelativeUnit.MINUTES
        seconds < 86400 -> seconds / 3600 to RelativeDateTimeFormatter.RelativeUnit.HOURS
        seconds < 2_592_000 -> seconds / 86400 to RelativeDateTimeFormatter.RelativeUnit.DAYS
        seconds < 31_536_000 -> seconds / 2_592_000 to RelativeDateTimeFormatter.RelativeUnit.MONTHS
        else -> seconds / 31_536_000 to RelativeDateTimeFormatter.RelativeUnit.YEARS
    }
    return format.format(amount.toDouble(), RelativeDateTimeFormatter.Direction.LAST, unit)
}

/** A labelled field with its help and what is wrong with it. */
@Composable
internal fun AccountsField(
    title: String,
    value: String,
    change: (String) -> Unit,
    help: String? = null,
    error: String? = null,
    placeholder: String = title,
    multiline: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text,
) {
    NessiePageMargin {
        NessieFormField(title, help = help, error = error) {
            val options = KeyboardOptions(keyboardType = keyboard, capitalization =
                if (keyboard == KeyboardType.Text) KeyboardCapitalization.Sentences else KeyboardCapitalization.None)
            val refused = error != null
            if (multiline) NessieTextArea(value, change, placeholder, hasError = refused, keyboardOptions = options)
            else NessieTextField(value, change, placeholder, hasError = refused, keyboardOptions = options)
        }
    }
}

/** What a person must do something about. */
@Composable
internal fun AccountsWarning(text: String, tone: NessieTone = NessieTone.Warning) {
    NessiePageMargin { NessieNotice(text, tone = tone) }
}
