package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun IssuerAppearance(read: IssuerRead, journal: IssuerJournal, errors: Set<String>, current: () -> Boolean) {
    val session = read.session
    IssuerLogo(read, journal, current)
    NessieSection(title = session.issuer("appearance.layoutTitle")) {
        NessieNotice(session.issuer("appearance.layoutHint"))
        IssuerFields(read, journal, listOf("template", "accentColor", "paperSize", "documentLocale", "logoPlacement", "logoSize")
            + IssuerForm.switches, errors)
    }
    NessieSection(title = session.issuer("appearance.paymentDetails")) {
        NessieNotice(session.issuer("appearance.paymentHint"))
        IssuerFields(read, journal, IssuerForm.payment + "defaultDueDays" + IssuerForm.notes, errors)
    }
    if (read.view) IssuerSample(read, journal.model, current)
}

internal fun IssuerForm.sample(): JSONObject {
    val spec = invoiceCountries.find { it.code == text("country") } ?: invoiceCountries.first { it.code == "GB" }
    val data = JSONObject().put("countryCode", spec.code).put("format", "pdf").put("appearance", appearance())
        .put("currency", text("currency").ifEmpty { spec.currency }).put("locale", text("documentLocale").ifEmpty { spec.locale })
        .put("taxTreatment", if (text("vatStatus") == "non_registered") "non_registered_domestic" else "domestic_standard")
        .put("legalForm", text("legalForm").ifEmpty { "eu_private_limited" })
    if (text("legalName").isNotEmpty()) data.put("legalName", text("legalName"))
    if (text("contact").isNotEmpty()) data.put("issuerContact", text("contact"))
    val lines = (1..4).map { text("address$it") }.filter(String::isNotEmpty)
    if (lines.isNotEmpty()) {
        val address = JSONObject().put("lines", JSONArray(lines)).put("countryCode", text("addressCountry").ifEmpty { spec.code })
        for (key in listOf("locality", "region", "postalCode")) if (text(key).isNotEmpty()) address.put(key, text(key))
        data.put("address", address)
    }
    for (key in listOf("registrations", "taxRegistrations")) {
        val rows = form.rows(key).filter { it.text("scheme").isNotBlank() && it.text("value").isNotBlank() }
        if (rows.isNotEmpty()) data.put(key, JSONArray(rows))
    }
    return data
}

@Composable
private fun IssuerSample(read: IssuerRead, model: IssuerForm, current: () -> Boolean) {
    val session = read.session
    val cache = LocalContext.current.cacheDir
    val files = LocalFinanceFiles.current
    val sample = remember(model.form) { model.sample() }
    val country = sample.text("countryCode")
    val title = session.issuer("appearance.previewTitle")
    var showing by remember { mutableStateOf(false) }
    var version by remember { mutableIntStateOf(0) }
    NessieSection(title = title) {
        NessieNotice(session.issuer("appearance.previewMeta", "paper" to model.text("paperSize"), "country" to session.issuerRegion(country)))
        if (!showing) NessieButton(title, { showing = true })
        else key(sample.toString(), version) {
            var preview by remember { mutableStateOf<ReceiptSource?>(null) }
            var failed by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) {
                try {
                    delay(650)
                    check(current() && model.errors().isEmpty())
                    val path = read.books.entities.path("$FINANCE_API/native/issuer/preview")
                    val name = "sample-invoice-" + country.lowercase() + ".pdf"
                    val source = session.previewAttachment(path, cache, RECEIPT_LIMIT.toLong(), sample) { file ->
                        withContext(Dispatchers.IO) { file.inputStream().use { ReceiptSource.read(name, it) } }
                    }
                    check(source.mime == "application/pdf" && current())
                    preview = source
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { failed = true }
            }
            val file = preview
            when {
                failed -> NessieErrorState(session.issuer("appearance.previewFailed"), onRetry = { version++ })
                file == null -> NessieSpinner(label = session.issuer("loading"))
                else -> {
                    FinanceOriginalPreview(session, file)
                    NessieButton(session.issuer("appearance.downloadSamplePdf"), {
                        if (current()) files.saveBytes(file.name, file.bytes)
                    }, enabled = !files.busy)
                }
            }
        }
    }
}
