package works.nessie.chat

import androidx.compose.runtime.*
import java.text.Normalizer
import java.util.Locale
import works.nessie.ui.*

@Composable
internal fun BankPicker(session: PageSession, select: (String) -> Unit, cancel: () -> Unit) {
    var country by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(1) }
    val locale = session.copy.locale
    fun name(code: String) = Locale.Builder().setRegion(code).build().getDisplayCountry(locale).ifEmpty { code }
    fun norm(value: String) = Normalizer.normalize(value, Normalizer.Form.NFD)
        .filterNot { it.category == CharCategory.NON_SPACING_MARK }.lowercase(locale)
    fun choose(code: String) {
        country = code
        text = ""
        query = ""
        page = 1
    }
    NessieSection(title = session.connection("add")) {
        NessieNotice(session.connection("instructions"))
        if (country.isNotEmpty()) {
            NessieButton(session.connection("countries"), { choose("") })
            NessieNotice(if (country == "*") session.connection("allBanks") else name(country))
        }
        NessieTextField(text, { text = it }, session.connection("search"))
        NessieButton(session.cashText("search"), { query = text.trim(); page = 1 }, enabled = text.length <= 100)
        NessieButton(session.finance("cancel"), cancel)
    }
    key(country, query, page) {
        val browsing = country.isNotEmpty() || query.isNotEmpty()
        val fields = mapOf("country" to country.takeUnless { it == "*" }, "search" to query,
            "page" to page.toString().takeIf { browsing })
        FinanceRead(session, rememberActions(), {
            session.financeRead(clientsQuery("bank-connections/directory", fields)).apply {
                val codes = getJSONArray("countries")
                require((0 until codes.length()).all { codes.getString(it).matches(Regex("[A-Z]{2}")) })
                require(optJSONArray("banks") != null && rows("banks").all {
                    (it.id.toLongOrNull() ?: 0L) > 0L && it.text("name").isNotEmpty() &&
                        (it.isNull("country") || it.text("country").matches(Regex("[A-Z]{2}")))
                })
            }
        }) { data, valid ->
            val regions = data.getJSONArray("countries")
            val codes = if (country.isNotEmpty() || page != 1) emptyList() else (0 until regions.length())
                .map { regions.getString(it) }.filter { norm(query) in norm(name(it)) || it.contains(query, ignoreCase = true) }
                .sortedBy { norm(name(it)) }
            if (country.isEmpty() && page == 1) NessieSection(title = session.connection("countries")) {
                if (query.isEmpty()) NessieListRow(session.connection("allBanks"), accessory = NessieRowAccessory.Chevron,
                    onClick = { if (valid()) choose("*") })
                for (code in codes) NessieListRow(name(code), accessory = NessieRowAccessory.Chevron,
                    onClick = { if (valid()) choose(code) })
            }
            if (browsing) {
                val banks = data.rows("banks")
                NessieSection(title = session.connection("bank")) {
                    if (banks.isEmpty() && codes.isEmpty()) NessieNotice(session.cashText("empty"))
                    for (bank in banks) {
                        val region = if (bank.isNull("country")) "" else name(bank.text("country"))
                        val test = if (bank.optBoolean("test")) session.connection("testBank") else ""
                        NessieListRow(bank.text("name"), subtitle = listOf(region, test).filter(String::isNotEmpty).joinToString(" · "),
                            accessory = NessieRowAccessory.Chevron, onClick = { if (valid()) select(bank.id) })
                    }
                }
                NessiePageMargin { NessiePager(page, data.optBoolean("hasMore"), { page-- }, { page++ }) }
            }
        }
    }
}
