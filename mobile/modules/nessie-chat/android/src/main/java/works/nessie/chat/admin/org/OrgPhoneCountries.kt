package works.nessie.chat

import androidx.compose.runtime.*
import java.text.Collator
import java.text.Normalizer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private const val COUNTRY_PAGE = 6
private val accents = Regex("\\p{Mn}+")

private fun folded(text: String): String =
    accents.replace(Normalizer.normalize(text.trim(), Normalizer.Form.NFD), "").lowercase()

/** What each country offers, read as the list reaches it. */
private class CountryChoices {
    var shown by mutableStateOf(emptyList<String>())
    var checking by mutableStateOf(true)
    var failed by mutableStateOf(emptySet<String>())
    private var choices by mutableStateOf(emptyMap<String, JSONObject>())

    fun isUnconfirmed(code: String): Boolean = code in failed || choices[code]?.optBoolean("incomplete") == true

    /** Reads on, two countries at a time, until [wanted] of them can be offered. */
    suspend fun search(session: AdminSession, named: List<String>, wanted: Int, offers: (String) -> Boolean) {
        checking = true
        var count = 0
        while (count < named.size && named.take(count).count(offers) < wanted) {
            val next = named.drop(count).take(2)
            count += next.size
            coroutineScope {
                next.filter { it !in choices && it !in failed }.map { async { read(session, it) } }.awaitAll()
            }
            shown = named.take(count)
        }
        if (named.isEmpty()) shown = emptyList()
        checking = false
    }

    private suspend fun read(session: AdminSession, code: String) {
        try {
            val answer = session.get(OrgPhones.BASE + "countries/" + segment(code) + "/choices")
            choices = choices + (code to answer)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = failed + code
        }
    }

    /** What a business can get there. An address rule that depends on the area cannot be promised here. */
    fun features(session: AdminSession, code: String, applicant: JSONObject?, all: Boolean): List<String> {
        val choice = choices[code] ?: return emptyList()
        val domestic = applicant?.text("country") == code || applicant?.rows("addresses").orEmpty()
            .any { it.text("state") == "ready" && it.text("country") == code }
        val types = choice.rows("types").filter {
            val policy = it.text("addressPolicy")
            all || policy == "worldwide" || (policy == "domestic" && domestic)
        }
        val kinds = types.map { it.text("numberType") }
        return buildList {
            if (types.any { it.optBoolean("voice") }) add(session.adminText("sms.countryPicker.calls"))
            if (types.any { it.optBoolean("sms") }) add(session.adminText("sms.countryPicker.sms"))
            if ("mobile" in kinds) add(session.adminText("sms.countryPicker.mobile"))
            if ("local" in kinds) add(session.adminText("sms.countryPicker.local"))
            if ("national" in kinds) add(session.adminText("sms.countryPicker.national"))
            if ("toll-free" in kinds) add(session.adminText("sms.countryPicker.tollFree"))
        }
    }
}

/**
 * Where a number can come from. Each country says what its numbers do and whether the business qualifies:
 * the addresses of the [applicant], when it is known, decide that.
 */
@Composable
internal fun OrgPhoneCountries(
    session: AdminSession, countries: List<String>, country: String, applicant: JSONObject?,
    choose: (String) -> Unit,
) {
    val state = remember { CountryChoices() }
    var query by remember { mutableStateOf("") }
    var all by remember { mutableStateOf(false) }
    var wanted by remember { mutableIntStateOf(COUNTRY_PAGE) }
    var attempt by remember { mutableIntStateOf(0) }
    val named = remember(query, countries, country) { matches(session, query, countries, country) }
    fun offers(code: String) = all || state.features(session, code, applicant, false).isNotEmpty()
    LaunchedEffect(query, all, wanted, attempt) { state.search(session, named, wanted, ::offers) }

    val reached = state.shown.filter { it in named }
    val listed = reached.filter(::offers)
    NessiePageMargin {
        NessieSearchField(query, {
            query = it
            wanted = COUNTRY_PAGE
        }, placeholder = session.adminText("sms.countryPicker.search"))
    }
    NessieSection {
        NessieSwitchRow(session.adminText("sms.countryPicker.showAll"), all, {
            all = it
            wanted = COUNTRY_PAGE
        })
    }
    if (listed.isNotEmpty()) NessieSection {
        for (code in listed) key(code) {
            val known = state.features(session, code, applicant, all)
            val detail = listOfNotNull(known.joinToString(", ").ifEmpty { null }, when {
                state.isUnconfirmed(code) -> session.adminText("sms.countryPicker.unconfirmed")
                known.isEmpty() -> session.adminText("sms.noInventory")
                else -> null
            })
            NessieListRow(OrgPhones.country(session, code), subtitle = detail.joinToString(" · "),
                accessory = if (code == country) NessieRowAccessory.Check else null, subtitleLines = 3,
                onClick = { choose(code) })
        }
    } else if (!state.checking) {
        NessieEmptyState(if (reached.any(state::isUnconfirmed)) session.adminText("sms.countryPicker.unconfirmed")
            else session.adminText("sms.countryPicker.empty"), icon = NessieIconName.Globe)
    }
    if (state.checking) {
        NessieSpinner(label = session.adminText("sms.countryPicker.checking"))
        return
    }
    if (reached.any { it in state.failed }) OrgButton(session.adminText("common.retry")) {
        state.failed = emptySet()
        attempt++
    }
    if (reached.size < named.size) {
        NessieLoadMore(NessiePagingState.More, { wanted += COUNTRY_PAGE },
            title = session.adminText("sms.countryPicker.more"))
    }
}

/** The countries the search names, the chosen or exactly typed one first. */
private fun matches(
    session: AdminSession, query: String, countries: List<String>, country: String,
): List<String> {
    val term = folded(query)
    val first = if (term.isEmpty()) country else term.uppercase()
    val names = Collator.getInstance(session.page.copy.locale)
    val named = countries.map { it to OrgPhones.country(session, it) }
        .filter { (code, name) -> term.isEmpty() || code.lowercase().startsWith(term) || term in folded(name) }
        .sortedWith { a, b -> names.compare(a.second, b.second) }.map { it.first }
    return named.sortedByDescending { it == first }
}
