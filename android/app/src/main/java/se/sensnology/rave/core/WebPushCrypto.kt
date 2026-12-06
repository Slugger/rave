package se.sensnology.rave.core

import java.math.BigInteger
import java.security.KeyFactory
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Web Push message decryption: RFC 8291 (keys) over RFC 8188 `aes128gcm` (records). The same
 * format Rave's `web_push.rs` writes for browsers; here it arrives inside an FCM data message.
 */
object WebPushCrypto {
    class DecryptException(message: String) : Exception(message)

    private const val HEADER_MIN = 16 + 4 + 1
    private const val TAG_BYTES = 16
    private const val POINT_BYTES = 65

    /**
     * Decrypts [message] for the receiver key pair ([uaPrivate], [uaPublic] as an uncompressed
     * P-256 point) and its 16-byte [authSecret].
     */
    fun decrypt(message: ByteArray, uaPrivate: ECPrivateKey, uaPublic: ByteArray, authSecret: ByteArray): ByteArray {
        if (message.size < HEADER_MIN) throw DecryptException("too short")
        val salt = message.copyOfRange(0, 16)
        val rs = ((message[16].toInt() and 0xff) shl 24) or ((message[17].toInt() and 0xff) shl 16) or
            ((message[18].toInt() and 0xff) shl 8) or (message[19].toInt() and 0xff)
        val idLen = message[20].toInt() and 0xff
        if (rs < TAG_BYTES + 2) throw DecryptException("bad record size")
        if (idLen != POINT_BYTES) throw DecryptException("bad key id")
        if (message.size < HEADER_MIN + idLen + TAG_BYTES + 1) throw DecryptException("too short")
        val asPublic = message.copyOfRange(HEADER_MIN, HEADER_MIN + idLen)
        val body = message.copyOfRange(HEADER_MIN + idLen, message.size)

        val shared = ecdh(uaPrivate, decodePoint(asPublic, uaPrivate.params))
        val keyInfo = "WebPush: info\u0000".toByteArray() + uaPublic + asPublic
        val ikm = hkdf(authSecret, shared, keyInfo, 32)
        val cek = hkdf(salt, ikm, "Content-Encoding: aes128gcm\u0000".toByteArray(), 16)
        val baseNonce = hkdf(salt, ikm, "Content-Encoding: nonce\u0000".toByteArray(), 12)

        val out = java.io.ByteArrayOutputStream()
        var offset = 0
        var seq = 0L
        while (offset < body.size) {
            val end = minOf(offset + rs, body.size)
            val last = end == body.size
            val record = try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, nonce(baseNonce, seq)))
                cipher.doFinal(body, offset, end - offset)
            } catch (e: Exception) {
                throw DecryptException("record $seq does not open: ${e.javaClass.simpleName}")
            }
            out.write(unpad(record, last))
            offset = end
            seq++
        }
        return out.toByteArray()
    }

    /** Strips the RFC 8188 padding: zeros, then the delimiter (2 for the last record, 1 before). */
    private fun unpad(record: ByteArray, last: Boolean): ByteArray {
        var i = record.size - 1
        while (i >= 0 && record[i].toInt() == 0) i--
        if (i < 0) throw DecryptException("no delimiter")
        val delimiter = record[i].toInt()
        if (delimiter != (if (last) 2 else 1)) throw DecryptException("bad delimiter")
        return record.copyOfRange(0, i)
    }

    private fun nonce(base: ByteArray, seq: Long): ByteArray {
        val n = base.copyOf()
        for (k in 0 until 8) {
            n[11 - k] = (n[11 - k].toInt() xor ((seq ushr (8 * k)).toInt() and 0xff)).toByte()
        }
        return n
    }

    private fun ecdh(priv: ECPrivateKey, pub: ECPublicKey): ByteArray {
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(priv)
        ka.doPhase(pub, true)
        return ka.generateSecret()
    }

    /** An uncompressed point (0x04 || X || Y) on the curve of [params]. */
    fun decodePoint(point: ByteArray, params: ECParameterSpec): ECPublicKey {
        if (point.size != POINT_BYTES || point[0].toInt() != 4) throw DecryptException("bad point")
        val x = BigInteger(1, point.copyOfRange(1, 33))
        val y = BigInteger(1, point.copyOfRange(33, 65))
        return try {
            KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), params)) as ECPublicKey
        } catch (e: Exception) {
            throw DecryptException("bad point: ${e.javaClass.simpleName}")
        }
    }

    /** An EC public key as an uncompressed point. */
    fun encodePoint(key: ECPublicKey): ByteArray =
        byteArrayOf(4) + fixed32(key.w.affineX) + fixed32(key.w.affineY)

    private fun fixed32(v: BigInteger): ByteArray {
        val b = v.toByteArray()
        return when {
            b.size == 32 -> b
            b.size > 32 -> b.copyOfRange(b.size - 32, b.size)
            else -> ByteArray(32 - b.size) + b
        }
    }

    /** HKDF-SHA256 (RFC 5869) for outputs up to 32 bytes: one expand block. */
    fun hkdf(salt: ByteArray, ikm: ByteArray, info: ByteArray, length: Int): ByteArray {
        require(length <= 32)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(salt, "HmacSHA256"))
        val prk = mac.doFinal(ikm)
        mac.init(SecretKeySpec(prk, "HmacSHA256"))
        mac.update(info)
        mac.update(1)
        return mac.doFinal().copyOf(length)
    }
}
