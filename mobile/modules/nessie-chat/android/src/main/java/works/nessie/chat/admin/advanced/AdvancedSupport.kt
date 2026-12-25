package works.nessie.chat

import android.icu.text.ListFormatter
import android.icu.text.PluralRules
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import android.net.Uri
import android.os.Build
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.*
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Currency
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Counted words, numbers and dates of the advanced Admin screens, in the language of the app. */
internal class AdvancedCopy(private val session: AdminSession) {
    private val locale get() = session.page.copy.locale

    private fun pluralForm(count: Int): String = PluralRules.forLocale(locale).select(count.toDouble())

    fun adminCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
        val copy = session.page.copy
        val chosen = listOf(key + "_" + pluralForm(count), key + "_other", key)
            .firstOrNull { copy.text("Admin", it) != it } ?: key
        return copy.text("Admin", chosen, "count" to number(count), *values)
    }

    fun number(value: Number, digits: Int = 0): String = NumberFormat.getNumberInstance(locale).apply {
        minimumFractionDigits = 0
        maximumFractionDigits = digits
    }.format(value)

    fun money(value: Double, currency: String = "USD", digits: IntRange = 2..2): String =
        NumberFormat.getCurrencyInstance(locale).apply {
            this.currency = Currency.getInstance(currency)
            minimumFractionDigits = digits.first
            maximumFractionDigits = digits.last
        }.format(value)

    fun percent(share: Double, digits: Int = 0): String = NumberFormat.getPercentInstance(locale).apply {
        maximumFractionDigits = digits
    }.format(share)

    /** A day, such as “12 December 2026”. */
    fun day(raw: String): String =
        parseTime(raw)?.let { DateFormat.getDateInstance(DateFormat.LONG, locale).format(it) }.orEmpty()

    fun dateTime(raw: String): String = session.page.copy.date(raw)

    fun relative(date: Date): String {
        val minutes = (date.time - System.currentTimeMillis()) / DateUtils.MINUTE_IN_MILLIS
        val size = kotlin.math.abs(minutes)
        val (amount, unit) = when {
            size < 60 -> size to RelativeDateTimeFormatter.RelativeUnit.MINUTES
            size < 24 * 60 -> size / 60 to RelativeDateTimeFormatter.RelativeUnit.HOURS
            else -> size / (24 * 60) to RelativeDateTimeFormatter.RelativeUnit.DAYS
        }
        val way = if (minutes > 0) RelativeDateTimeFormatter.Direction.NEXT
            else RelativeDateTimeFormatter.Direction.LAST
        return RelativeDateTimeFormatter.getInstance(ULocale.forLocale(locale)).format(amount.toDouble(), way, unit)
    }

    fun list(words: List<String>, or: Boolean = false): String {
        if (words.size < 2) return words.firstOrNull().orEmpty()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && or) {
            return ListFormatter.getInstance(ULocale.forLocale(locale), ListFormatter.Type.OR, ListFormatter.Width.WIDE)
                .format(words)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !or) {
            return ListFormatter.getInstance(locale).format(words)
        }
        return words.joinToString(", ")
    }
}

/** What a refused request says to a person. The server's own words are English, so they are never shown. */
internal fun advancedFailure(session: AdminSession, error: Throwable, fallback: String? = null): String {
    if (error is CancellationException) throw error
    val general = fallback ?: session.adminText("common.forms.actionFailed")
    val failure = error as? PageFailure ?: return general
    return when (advancedStatus(failure)) {
        401 -> session.adminText("common.forms.signInAgain")
        403 -> session.adminText("common.forms.forbidden")
        502, 503, 504 ->
            if (advancedCode(failure) == "UOA_AUTHORIZATION_UNAVAILABLE") {
                session.adminText("common.forms.accessUnavailable")
            } else session.adminText("common.forms.serviceUnavailable")
        else -> general
    }
}

/** The HTTP status of a refusal, or 0 when the request never got an answer. */
internal fun advancedStatus(error: Throwable): Int =
    (error as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull() ?: 0

/** The machine code the server gave for a refusal. */
internal fun advancedCode(error: Throwable): String = (error as? PageFailure)?.detail?.text("code").orEmpty()

internal fun JSONObject.advancedNumber(name: String): Double? = (opt(name) as? Number)?.toDouble()
internal fun JSONObject.advancedCount(name: String): Int = (opt(name) as? Number)?.toInt() ?: 0
internal fun JSONObject.advancedStrings(name: String): List<String> {
    val list = optJSONArray(name) ?: return emptyList()
    return (0 until list.length()).mapNotNull { list.opt(it) as? String }
}
internal fun List<String>.advancedArray(): JSONArray = JSONArray().also { list -> forEach { list.put(it) } }

/** Query strings with every reserved character escaped. Empty values are left out. */
internal fun advancedPath(path: String, vararg query: Pair<String, String?>): String {
    val parts = query.mapNotNull { (name, value) ->
        value?.takeIf { it.isNotEmpty() }?.let { name + "=" + Uri.encode(it) }
    }
    return if (parts.isEmpty()) path else path + "?" + parts.joinToString("&")
}

/** One write at a time, with what it is doing and why it was refused. A failed write is never repeated by itself. */
internal class AdvancedActions(private val session: AdminSession, private val scope: CoroutineScope) {
    var busy by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf<String?>(null)
    var notice by mutableStateOf<String?>(null)
    var version by mutableIntStateOf(0)
        private set

    fun refresh() { version++ }

    /** [saying] answers a refusal; [exactly] keeps those words whatever the refusal was. */
    fun run(
        id: String, saying: String? = null, exactly: Boolean = false,
        recover: ((Exception) -> String?)? = null, work: suspend () -> Unit,
    ) {
        if (busy != null) return
        busy = id
        error = null
        notice = null
        scope.launch {
            try {
                work()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refusal: Exception) {
                // An empty answer means the screen says it in its own place.
                error = (recover?.invoke(refusal) ?: saying?.takeIf { exactly }
                    ?: advancedFailure(session, refusal, saying)).ifEmpty { null }
            } finally {
                busy = null
            }
        }
    }
}

@Composable
internal fun rememberAdvancedActions(session: AdminSession): AdvancedActions {
    val scope = rememberCoroutineScope()
    return remember(scope, session) { AdvancedActions(session, scope) }
}

@Composable
internal fun rememberAdvancedCopy(session: AdminSession): AdvancedCopy = remember(session) { AdvancedCopy(session) }

/** Reads what a part of the screen shows, and shows the wait and the refusal in its place. */
@Composable
internal fun <T : Any> AdvancedRead(
    session: AdminSession, key: Any, failure: String, version: Any = 0, every: Long? = null,
    load: suspend () -> T, content: @Composable ColumnScope.(T) -> Unit,
) {
    var value by remember(key) { mutableStateOf<T?>(null) }
    var error by remember(key) { mutableStateOf<String?>(null) }
    var attempt by remember(key) { mutableIntStateOf(0) }
    // What another screen changed is read again when the person comes back.
    var returned by remember(key) { mutableIntStateOf(0) }
    val latest by rememberUpdatedState(load)
    RefreshVisiblePage(session.page, busy = false) { returned++ }
    LaunchedEffect(key, version, attempt, returned, LocalGrantRevision.current) {
        while (true) {
            try {
                value = latest()
                error = null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refusal: Exception) {
                if (advancedStatus(refusal) in listOf(401, 403, 404, 410)) value = null
                error = advancedFailure(session, refusal, failure)
            }
            delay(every ?: return@LaunchedEffect)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { attempt++ }) }
        val shown = value
        if (shown != null) content(shown) else if (error == null) NessieSpinner()
    }
}

/** Rows of a list already read whole, a page at a time. */
@Composable
internal fun <T> AdvancedPages(
    session: AdminSession, items: List<T>, id: (T) -> String, title: String? = null, footer: String? = null,
    row: @Composable (T) -> Unit,
) {
    var page by remember { mutableIntStateOf(1) }
    var pageSize by remember { mutableIntStateOf(25) }
    val pageCount = maxOf(1, (items.size + pageSize - 1) / pageSize)
    val current = minOf(page, pageCount)
    NessieSection(title = title, footer = footer) {
        items.drop((current - 1) * pageSize).take(pageSize).forEach { item -> key(id(item)) { row(item) } }
    }
    AdminPager(session, current, pageCount, items.size, pageSize, onPage = { page = it }, onPageSize = {
        pageSize = it
        page = 1
    })
}
