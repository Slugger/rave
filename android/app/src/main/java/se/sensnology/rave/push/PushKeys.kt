package se.sensnology.rave.push

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import se.sensnology.rave.Prefs
import se.sensnology.rave.core.WebPushCrypto
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The Web Push receiver keys (RFC 8291): a P-256 key pair and a 16-byte auth secret, made once per
 * server. Android Keystore can do ECDH only from API 31, so the EC key is a software key whose
 * private part is stored encrypted under an AES-GCM key that never leaves the Keystore.
 */
class PushKeys(context: Context) {
    class Keys(val privateKey: ECPrivateKey, val publicPoint: ByteArray, val authSecret: ByteArray) {
        val p256dh: String get() = b64url(publicPoint)
        val auth: String get() = b64url(authSecret)
    }

    private val prefs = Prefs(context)

    @Synchronized
    fun getOrCreate(): Keys = load() ?: create()

    /** The stored keys, or null when there are none or they no longer open (Keystore wiped). */
    @Synchronized
    fun load(): Keys? {
        val wrappedKey = prefs.getRaw(KEY_PRIVATE) ?: return null
        val wrappedAuth = prefs.getRaw(KEY_AUTH) ?: return null
        val publicPoint = prefs.getRaw(KEY_PUBLIC)?.let { Base64.decode(it, Base64.NO_WRAP) } ?: return null
        return try {
            val pkcs8 = unwrap(wrappedKey)
            val priv = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(pkcs8)) as ECPrivateKey
            Keys(priv, publicPoint, unwrap(wrappedAuth))
        } catch (e: Exception) {
            Log.w(TAG, "Push keys do not open (${e.javaClass.simpleName}); making new ones")
            null
        }
    }

    private fun create(): Keys {
        val gen = KeyPairGenerator.getInstance("EC")
        gen.initialize(ECGenParameterSpec("secp256r1"), SecureRandom())
        val pair = gen.generateKeyPair()
        val auth = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val point = WebPushCrypto.encodePoint(pair.public as ECPublicKey)
        prefs.putRaw(KEY_PRIVATE, wrap(pair.private.encoded))
        prefs.putRaw(KEY_AUTH, wrap(auth))
        prefs.putRaw(KEY_PUBLIC, Base64.encodeToString(point, Base64.NO_WRAP))
        return Keys(pair.private as ECPrivateKey, point, auth)
    }

    /** Forgets the keys (server change). */
    @Synchronized
    fun delete() {
        prefs.putRaw(KEY_PRIVATE, null)
        prefs.putRaw(KEY_AUTH, null)
        prefs.putRaw(KEY_PUBLIC, null)
        try {
            KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }.deleteEntry(WRAP_ALIAS)
        } catch (e: Exception) {
            Log.w(TAG, "Keystore entry not deleted: ${e.javaClass.simpleName}")
        }
    }

    private fun wrappingKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (ks.getKey(WRAP_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(WRAP_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun wrap(plain: ByteArray): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, wrappingKey())
        val iv = cipher.iv
        val ct = cipher.doFinal(plain)
        return Base64.encodeToString(byteArrayOf(iv.size.toByte()) + iv + ct, Base64.NO_WRAP)
    }

    private fun unwrap(stored: String): ByteArray {
        val all = Base64.decode(stored, Base64.NO_WRAP)
        val ivLen = all[0].toInt()
        val iv = all.copyOfRange(1, 1 + ivLen)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, wrappingKey(), GCMParameterSpec(128, iv))
        return cipher.doFinal(all, 1 + ivLen, all.size - 1 - ivLen)
    }

    companion object {
        private const val TAG = "RavePush"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val WRAP_ALIAS = "rave_push_wrap"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val KEY_PRIVATE = "push_key_private"
        private const val KEY_AUTH = "push_key_auth"
        private const val KEY_PUBLIC = "push_key_public"

        fun b64url(bytes: ByteArray): String =
            Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }
}
