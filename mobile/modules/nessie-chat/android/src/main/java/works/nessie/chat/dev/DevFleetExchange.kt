package works.nessie.chat

import android.util.Base64
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.UUID
import java.util.zip.GZIPInputStream
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Wire-compatible with admin/builderella/transport.ts. Credentials never enter a PageSession request. */
internal class DevFleetExchange(private val host: JSONObject, private val token: String) {
    class Denied : Exception()
    class Expired : Exception()
    private val encoding = Base64.NO_PADDING or Base64.NO_WRAP or Base64.URL_SAFE

    private fun coordinate(n: BigInteger): ByteArray {
        val bytes = n.toByteArray()
        val length = minOf(bytes.size, 32)
        return ByteArray(32).also { bytes.copyInto(it, 32 - length, bytes.size - length) }
    }

    private fun inflate(bytes: ByteArray): JSONObject {
        val output = ByteArrayOutputStream()
        GZIPInputStream(bytes.inputStream()).use { input ->
            val buffer = ByteArray(32_768)
            while (true) {
                val length = input.read(buffer)
                if (length < 0) break
                require(output.size() + length <= 8 * 1024 * 1024)
                output.write(buffer, 0, length)
            }
        }
        return JSONObject(output.toString("UTF-8"))
    }

    suspend fun send(
        path: String, method: String = "GET", body: JSONObject? = null, relay: suspend (JSONObject) -> JSONObject,
    ): JSONObject = withContext(Dispatchers.IO) {
        if (token.length !in 1..1024 || token.any { it.code !in 33..126 }) throw Denied()
        val publicKey = host.getString("publicKey")
        val raw = Base64.decode(publicKey, encoding)
        require(raw.size == 65 && raw[0] == 4.toByte())
        val pair = KeyPairGenerator.getInstance("EC").run {
            initialize(ECGenParameterSpec("secp256r1"))
            generateKeyPair()
        }
        val client = pair.public as ECPublicKey
        val clientBytes = byteArrayOf(4) + coordinate(client.w.affineX) + coordinate(client.w.affineY)
        val machine = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
        val peer = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(machine, client.params))
        val key = KeyAgreement.getInstance("ECDH").run {
            init(pair.private)
            doPhase(peer, true)
            SecretKeySpec(generateSecret(), "AES")
        }
        val id = UUID.randomUUID().toString()
        val expires = System.currentTimeMillis() + 30_000
        val fleet = host.getString("fleetId")
        val context = listOf(id, expires, fleet, publicKey).joinToString("|")
        val input = JSONObject().put("method", method).put("path", path).put("token", token).put("body", body)
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(("request|" + context).toByteArray())
        val payload = iv + cipher.doFinal(input.toString().toByteArray())
        val reply = relay(JSONObject().put("id", id).put("expiresAt", expires).put("fleetId", fleet)
            .put("executorId", host.getString("executorId")).put("publicKey", publicKey)
            .put("clientKey", Base64.encodeToString(clientBytes, encoding))
            .put("payload", Base64.encodeToString(payload, encoding)))
        if (reply.text("id") != id || System.currentTimeMillis() >= expires) throw Expired()
        require(reply.text("payload").length <= 524_288)
        val bytes = Base64.decode(reply.getString("payload"), encoding)
        require(bytes.size >= 28)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(("response|" + context).toByteArray())
        val packet = inflate(cipher.doFinal(bytes, 12, bytes.size - 12))
        when (packet.getInt("status")) {
            401 -> throw Denied()
            409 -> throw Expired()
            in 200..299 -> Unit
            else -> error("Controller unavailable")
        }
        val text = packet.getString("text").trim()
        when {
            text.isEmpty() && method != "GET" -> JSONObject()
            text.startsWith("[") -> JSONObject().put("items", JSONArray(text))
            else -> JSONObject(text)
        }
    }
}
