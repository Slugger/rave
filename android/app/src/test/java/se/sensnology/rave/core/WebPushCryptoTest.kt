package se.sensnology.rave.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class WebPushCryptoTest {
    private fun b64(s: String): ByteArray = Base64.getUrlDecoder().decode(s)

    private val params: ECParameterSpec by lazy {
        val gen = KeyPairGenerator.getInstance("EC")
        gen.initialize(ECGenParameterSpec("secp256r1"))
        (gen.generateKeyPair().public as ECPublicKey).params
    }

    private fun privateKey(raw: ByteArray): ECPrivateKey =
        KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, raw), params)) as ECPrivateKey

    // RFC 8291, appendix A.
    private val uaPrivate = b64("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")
    private val uaPublic = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
    private val auth = b64("BTBZMqHH6r4Tts7J_aSIgg")
    private val message = b64(
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    )

    @Test
    fun decryptsTheRfc8291Example() {
        val plain = WebPushCrypto.decrypt(message, privateKey(uaPrivate), uaPublic, auth)
        assertEquals("When I grow up, I want to be a watermelon", String(plain, Charsets.UTF_8))
    }

    @Test
    fun encodesThePublicPointLikeTheRfc() {
        val decoded = WebPushCrypto.decodePoint(uaPublic, params)
        assertArrayEquals(uaPublic, WebPushCrypto.encodePoint(decoded))
    }

    @Test
    fun refusesATamperedMessage() {
        val bad = message.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 1).toByte() }
        assertThrows(WebPushCrypto.DecryptException::class.java) {
            WebPushCrypto.decrypt(bad, privateKey(uaPrivate), uaPublic, auth)
        }
    }

    @Test
    fun refusesTheWrongAuthSecret() {
        assertThrows(WebPushCrypto.DecryptException::class.java) {
            WebPushCrypto.decrypt(message, privateKey(uaPrivate), uaPublic, ByteArray(16))
        }
    }

    @Test
    fun refusesTruncatedHeaders() {
        assertThrows(WebPushCrypto.DecryptException::class.java) {
            WebPushCrypto.decrypt(message.copyOf(40), privateKey(uaPrivate), uaPublic, auth)
        }
    }

    @Test
    fun stripsPaddingAndReadsSeveralRecords() {
        val gen = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
        val ua = gen.generateKeyPair()
        val uaPoint = WebPushCrypto.encodePoint(ua.public as ECPublicKey)
        val secret = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val text = "{\"title\":\"Hej\",\"body\":\"Inkorg\",\"tag\":\"t\",\"hash\":\"#/mail/INBOX/1\"}".repeat(3).toByteArray()

        val padded = encrypt(uaPoint, secret, text, padding = 500, rs = 4096)
        assertArrayEquals(text, WebPushCrypto.decrypt(padded, ua.private as ECPrivateKey, uaPoint, secret))

        val multi = encrypt(uaPoint, secret, text, padding = 0, rs = 64)
        assertArrayEquals(text, WebPushCrypto.decrypt(multi, ua.private as ECPrivateKey, uaPoint, secret))
    }

    /** A test-side RFC 8291 encryptor (padding, record size) to exercise the decryptor. */
    private fun encrypt(uaPoint: ByteArray, secret: ByteArray, plain: ByteArray, padding: Int, rs: Int): ByteArray {
        val gen = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
        val asKeys = gen.generateKeyPair()
        val asPoint = WebPushCrypto.encodePoint(asKeys.public as ECPublicKey)
        val ka = KeyAgreement.getInstance("ECDH").apply {
            init(asKeys.private)
            doPhase(WebPushCrypto.decodePoint(uaPoint, params), true)
        }
        val ikm = WebPushCrypto.hkdf(secret, ka.generateSecret(), "WebPush: info\u0000".toByteArray() + uaPoint + asPoint, 32)
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val cek = WebPushCrypto.hkdf(salt, ikm, "Content-Encoding: aes128gcm\u0000".toByteArray(), 16)
        val nonce = WebPushCrypto.hkdf(salt, ikm, "Content-Encoding: nonce\u0000".toByteArray(), 12)
        val chunk = rs - 16 - 1
        val records = ArrayList<ByteArray>()
        var off = 0
        var seq = 0
        while (true) {
            val end = minOf(off + chunk, plain.size)
            val last = end == plain.size
            var record = plain.copyOfRange(off, end) + byteArrayOf(if (last) 2 else 1)
            if (last) record += ByteArray(minOf(padding, chunk - (end - off)))
            val n = nonce.copyOf().also { it[11] = (it[11].toInt() xor seq).toByte() }
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, n))
            records += c.doFinal(record)
            off = end
            seq++
            if (last) break
        }
        val header = salt + byteArrayOf((rs ushr 24).toByte(), (rs ushr 16).toByte(), (rs ushr 8).toByte(), rs.toByte()) +
            byteArrayOf(65) + asPoint
        return records.fold(header) { acc, r -> acc + r }
    }
}
