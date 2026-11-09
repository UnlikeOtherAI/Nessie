package expo.modules.nessiekelpie

import org.json.JSONObject

internal data class KelpieGrant(
    val subject: String,
    val session: String,
    val token: String,
    val expiresAt: Long,
) {
    companion object {
        const val ISSUER = "https://authentication.unlikeotherai.com"
        const val RESOURCE = "https://api.nessie.works/api/kelpie/connect"

        fun decode(value: JSONObject): KelpieGrant {
            require(value.keys().asSequence().toSet() == setOf("issuer", "subject", "session", "accessToken", "expiresAt", "resource"))
            require(value.getString("issuer") == ISSUER && value.getString("resource") == RESOURCE)
            val subject = value.getString("subject")
            val session = value.getString("session")
            val token = value.getString("accessToken")
            val expires = value.getLong("expiresAt")
            require(subject.isNotEmpty() && subject.toByteArray().size <= 256)
            require(Regex("[a-f0-9]{64}").matches(session) && token.isNotEmpty() && token.length <= 16_384)
            require(expires - System.currentTimeMillis() in 1..125_000)
            return KelpieGrant(subject, session, token, expires)
        }
    }
}
