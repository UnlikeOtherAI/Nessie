package works.nessie.chat

import android.util.Base64
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.zip.GZIPOutputStream
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/** Local fixture for the standalone probe. No real token, controller or network. */
internal class ProbeController {
    private val encoding = Base64.NO_PADDING or Base64.NO_WRAP or Base64.URL_SAFE
    private val fleet = "flt_" + "a".repeat(32)
    private val job = "job_" + "c".repeat(32)
    private val pair = KeyPairGenerator.getInstance("EC").run {
        initialize(ECGenParameterSpec("secp256r1"))
        generateKeyPair()
    }
    private val key = pair.public as ECPublicKey
    private val publicKey = Base64.encodeToString(key.encoded.takeLast(65).toByteArray(), encoding)
    private var cancelled = false

    fun hosts() = """[{"label":"Print studio","executorId":"studio","fleetId":"$fleet","publicKey":"$publicKey"}]"""

    fun respond(envelope: JSONObject): String {
        require(!envelope.has("token") && !envelope.has("path") && envelope.getString("publicKey") == publicKey)
        val raw = Base64.decode(envelope.getString("clientKey"), encoding)
        val client = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
        val peer = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(client, key.params))
        val secret = KeyAgreement.getInstance("ECDH").run {
            init(pair.private)
            doPhase(peer, true)
            SecretKeySpec(generateSecret(), "AES")
        }
        val context = listOf(envelope.id, envelope.getLong("expiresAt"), fleet, publicKey).joinToString("|")
        val bytes = Base64.decode(envelope.getString("payload"), encoding)
        val reader = Cipher.getInstance("AES/GCM/NoPadding")
        reader.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(128, bytes, 0, 12))
        reader.updateAAD("request|$context".toByteArray())
        val input = JSONObject(String(reader.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
        val status = if (input.text("token") == "demo") 200 else 401
        val row = cardJson("id" to job, "project_name" to "Print studio", "recipe" to "Proof build",
            "phase" to if (cancelled) "finished" else "queued", "cancel_requested" to cancelled)
        if (cancelled) row.put("outcome", cardJson("type" to "cancelled"))
        val text = if (status != 200) "" else when (input.text("path").substringBefore('?')) {
            "/whoami" -> """{"name":"Sky","fleet_id":"$fleet","principal_id":"print","role":"developer"}"""
            "/fleet" -> """{"fleet_id":"$fleet","running":1,"queued":1,"environments":0,
                "machines":[{"id":"mac","name":"Print Mac","connected":true,"lifecycle":"ready",
                "reserved":{"cpu_milli":1000},"managed_ceiling":{"cpu_milli":4000}}]}"""
            "/jobs" -> "[$row]"
            "/queue" -> """{"entries":[{"job":$row}]}"""
            "/jobs/$job" -> row.toString()
            "/jobs/$job/logs" -> """{"entries":[{"step":"Proof","text":"Page one printed."}]}"""
            "/jobs/$job/artifacts" -> """[{"path":"preview.pdf","size":821}]"""
            "/jobs/$job/cancel" -> { require(input.text("method") == "POST"); cancelled = true; row.toString() }
            else -> "[]"
        }
        val zipped = ByteArrayOutputStream()
        GZIPOutputStream(zipped).use { it.write(cardJson("status" to status, "text" to text).toString().toByteArray()) }
        val writer = Cipher.getInstance("AES/GCM/NoPadding")
        writer.init(Cipher.ENCRYPT_MODE, secret)
        writer.updateAAD("response|$context".toByteArray())
        val payload = Base64.encodeToString(writer.iv + writer.doFinal(zipped.toByteArray()), encoding)
        return cardJson("id" to envelope.id, "payload" to payload).toString()
    }
}
