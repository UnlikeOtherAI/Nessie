package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal val receiptCurrencies = listOf("GBP", "EUR", "USD", "CZK", "JPY", "KWD", "PLN", "HUF", "RON", "DKK", "SEK", "BGN")

internal data class ReceiptDraft(
    val key: String,
    val values: Map<String, String> = emptyMap(),
    val edited: Set<String> = emptySet(),
    val source: ReceiptSource? = null,
    val uncertain: Boolean = false,
) {
    operator fun get(field: String) = values[field].orEmpty()
    fun edit(field: String, value: String) = copy(values = values + (field to value), edited = edited + field)
    fun replace(file: ReceiptSource) = copy(source = file, values = values.filterKeys { it in edited })
    fun fill(facts: JSONObject): ReceiptDraft {
        val fields = mapOf("merchant" to facts.text("supplier"), "date" to facts.text("date"),
            "description" to facts.text("supplier"), "amount" to facts.obj("money").text("amount"),
            "currency" to facts.obj("money").text("currency"), "vatAmount" to facts.text("vatAmount"))
        val money = setOf("currency", "amount", "vatAmount")
        val preserveMoney = get("currency").isNotEmpty() && get("currency") != fields["currency"] &&
            edited.any { it in money }
        return copy(values = values + fields.filter { (key, value) ->
            key !in edited && value.isNotEmpty() && !(preserveMoney && key in money)
        })
    }

    fun facts(): JSONObject? = if (get("paidBy") in setOf("company", "employee")) {
        bookFacts()?.put("paidBy", get("paidBy"))
    } else null

    fun bookFacts(): JSONObject? {
        val currency = get("currency")
        val scale = when (currency) { "JPY" -> 0; "KWD" -> 3; else -> 2 }
        val total = financeDecimal(get("amount"), scale, true) ?: return null
        val description = get("description").trim()
        val merchant = get("merchant").trim()
        val vat = get("vatAmount")
        if (description.length !in 1..240 || merchant.length > 240 || get("date").isEmpty() ||
            currency !in receiptCurrencies) return null
        return JSONObject().put("label", description).put("date", get("date"))
            .put("merchant", merchant.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
            .put("money", JSONObject().put("amount", total).put("currency", currency))
            .put("vatAmount", if (vat.isEmpty()) JSONObject.NULL else financeDecimal(vat, 3, false) ?: return null)
    }

    fun serialize(): ByteArray = JSONObject().put("values", JSONObject(values)).put("edited", JSONArray(edited.toList()))
        .put("source", source?.wire()).put("key", key).put("uncertain", uncertain).toString().toByteArray()

    companion object {

        fun initial(id: String?, row: JSONObject?): ReceiptDraft {
            val facts = row?.obj("facts")
            val values = if (facts == null) emptyMap() else mapOf(
                "description" to facts.text("label"), "date" to facts.text("date"),
                "currency" to facts.obj("money").text("currency"), "amount" to facts.obj("money").text("amount"),
                "vatAmount" to facts.text("vatAmount"), "merchant" to facts.text("merchant"),
                "paidBy" to facts.text("paidBy"))
            return ReceiptDraft(id ?: UUID.randomUUID().toString(), values)
        }

        fun restore(bytes: ByteArray): ReceiptDraft {
            val data = JSONObject(bytes.decodeToString())
            val values = data.getJSONObject("values")
            val edited = data.getJSONArray("edited")
            val original = data.optJSONObject("source")?.let {
                ReceiptSource.read(it.getString("filename"),
                    Base64.decode(it.getString("original"), Base64.NO_WRAP).inputStream())
            }
            val key = data.getString("key")
            require(financeId(key))
            return ReceiptDraft(key, values.keys().asSequence().associateWith { values.getString(it) },
                (0 until edited.length()).map { edited.getString(it) }.toSet(), original, data.getBoolean("uncertain"))
        }
    }
}

/** A form and its original are a single private record. Retiring the session invalidates the address. */
internal class ReceiptStore(context: Context, route: PageRoute, sessionId: String, key: String?) {
    private val store = FinanceDeviceStore(context, route, sessionId, key, PersonShelf.Receipts)
    suspend fun read() = store.read()?.let { ReceiptDraft.restore(it) }
    suspend fun write(draft: ReceiptDraft?) = store.write(draft?.serialize())
}

internal class FinanceDeviceStore(
    context: Context, route: PageRoute, sessionId: String, key: String?, shelf: PersonShelf = PersonShelf.Invoices,
    private val expires: Boolean = true,
) {
    private val people = PersonStore.files(context)
    private val user = route.user
    private val file = if (key == null || sessionId.isBlank()) null else {
        val scope = JSONArray(listOf(route.origin, route.organization, route.team, route.user, sessionId, key)).toString()
        AtomicFile(people.item(PersonFiles.digest(scope), shelf, user))
    }

    suspend fun read(): ByteArray? = withContext(Dispatchers.IO) {
        lock.withLock {
            if (!expires) return@withLock file?.takeIf { it.baseFile.exists() }?.readFully()
            val minimum = System.currentTimeMillis() - 7 * 86_400_000L
            file?.baseFile?.parentFile?.listFiles()?.filter { it.lastModified() <= minimum }?.forEach { it.delete() }
            file?.takeIf { it.baseFile.lastModified() > minimum }?.readFully()
        }
    }

    suspend fun write(bytes: ByteArray?, compare: Boolean = false, expected: ByteArray? = null) = withContext(Dispatchers.IO) {
        lock.withLock {
            ensureActive()
            if (file == null) {
                if (compare) throw DraftStateError("storage")
                return@withLock
            }
            if (compare) {
                val stored = if (file.baseFile.exists()) file.readFully() else null
                if (!stored.contentEquals(expected)) throw DraftStateError("mismatch")
            }
            if (bytes == null) return@withLock file.delete()
            people.open(file.baseFile, user)
            val output = file.startWrite()
            try {
                output.write(bytes)
                file.finishWrite(output)
            } catch (error: Exception) {
                file.failWrite(output)
                throw error
            }
            if (compare && !file.readFully().contentEquals(bytes)) throw DraftStateError("storage")
        }
    }

    companion object { private val lock = Mutex() }
}
