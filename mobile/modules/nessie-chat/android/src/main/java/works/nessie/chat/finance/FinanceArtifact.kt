package works.nessie.chat

import org.json.JSONObject
import java.io.File

internal const val FINANCE_RENDER_VERSION = "finance-native-document-v3"

internal class FinanceArtifact(
    val ledger: String, val kind: String, val document: String, val format: String,
    val locale: String? = null, val exact: JSONObject? = null,
) {
    suspend fun resolve(session: PageSession): Pair<String, JSONObject> {
        val fields = mapOf("ledgerId" to ledger, "kind" to kind, "documentId" to document, "format" to format)
        val artifact = exact ?: session.post("$FINANCE_API/native/artifacts/prepare", JSONObject(fields).put("locale", locale))
        require(session.active() && valid(artifact, document) && artifact.text("format") == format)
        val query = fields + mapOf("artifactId" to artifact.text("artifactId"), "disposition" to "download")
        return clientsQuery("$FINANCE_API/native/artifacts/download", query) to artifact
    }

    companion object {
        fun valid(row: JSONObject, document: String) =
            row.text("documentId") == document && row.optInt("documentVersion") == 1 && financeId(row.text("artifactId")) &&
                row.text("sha256").matches(Regex("[a-f0-9]{64}")) && row.text("format") in setOf("pdf", "html") &&
                row.optLong("byteLength") in 1..16_777_216L && row.text("customerAvailability") == "not_asserted"

        fun verify(file: File, artifact: JSONObject) {
            require(file.length() == artifact.getLong("byteLength"))
            require(FinanceCommitment.sha256(file.readBytes()) == artifact.text("sha256"))
        }
    }
}

internal class ArtifactRequest(
    val artifact: FinanceArtifact, val current: () -> Boolean, val saved: () -> Unit,
)
