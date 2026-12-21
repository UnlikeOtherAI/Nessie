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
import java.io.File
import java.security.MessageDigest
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
        return copy(values = values + fields.filter { (key, value) -> key !in edited && value.isNotEmpty() })
    }

    private fun amount(value: String, scale: Int, signed: Boolean): String? {
        val raw = value.replace(',', '.')
        if (!decimal.matches(raw) || raw.substringAfter('.', "").length > scale ||
            (raw.startsWith('-') && (!signed || raw.none { it in '1'..'9' }))) return null
        return raw
    }

    fun facts(): JSONObject? {
        val currency = get("currency")
        val scale = when (currency) { "JPY" -> 0; "KWD" -> 3; else -> 2 }
        val total = amount(get("amount"), scale, true) ?: return null
        val description = get("description").trim()
        val merchant = get("merchant").trim()
        val vat = get("vatAmount")
        if (description.length !in 1..240 || merchant.length > 240 || get("date").isEmpty() ||
            currency !in receiptCurrencies || get("paidBy") !in setOf("company", "employee")) return null
        return JSONObject().put("label", description).put("date", get("date")).put("paidBy", get("paidBy"))
            .put("merchant", merchant.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
            .put("money", JSONObject().put("amount", total).put("currency", currency))
            .put("vatAmount", if (vat.isEmpty()) JSONObject.NULL else amount(vat, 3, false) ?: return null)
    }

    fun serialize(): ByteArray = JSONObject().put("values", JSONObject(values)).put("edited", JSONArray(edited.toList()))
        .put("source", source?.wire()).put("key", key).put("uncertain", uncertain).toString().toByteArray()

    companion object {
        private val decimal = Regex("""-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,3})?""")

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
    private val folder = File(context.noBackupFilesDir, "finance-receipts")
    private val file = if (key == null || sessionId.isBlank()) null else {
        val scope = JSONArray(listOf(route.origin, route.organization, route.team, route.user, sessionId, key)).toString()
        val digest = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray())
        AtomicFile(File(folder, digest.joinToString("") { "%02x".format(it) }))
    }

    suspend fun read(): ReceiptDraft? = withContext(Dispatchers.IO) {
        lock.withLock {
            val minimum = System.currentTimeMillis() - 7 * 86_400_000L
            folder.listFiles()?.filter { it.lastModified() <= minimum }?.forEach { it.delete() }
            file?.takeIf { it.baseFile.lastModified() > minimum }?.let { ReceiptDraft.restore(it.readFully()) }
        }
    }

    suspend fun write(draft: ReceiptDraft?) = withContext(Dispatchers.IO) {
        lock.withLock {
            ensureActive()
            if (file == null) return@withLock
            if (draft == null) return@withLock file.delete()
            check(folder.isDirectory || folder.mkdirs())
            val output = file.startWrite()
            try {
                output.write(draft.serialize())
                file.finishWrite(output)
            } catch (error: Exception) {
                file.failWrite(output)
                throw error
            }
        }
    }

    companion object { private val lock = Mutex() }
}
