package se.sensnology.rave.push

import android.util.Base64
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import se.sensnology.rave.Prefs
import se.sensnology.rave.core.PushPayload
import se.sensnology.rave.core.WebPushCrypto

/**
 * FCM data messages from the relay: `{"t": kind, "d": base64url(aes128gcm ciphertext)}`, the same
 * encrypted payload a browser would get by Web Push. Nothing in the message is trusted, and nothing
 * is shown, until `d` opens with this device's RFC 8291 keys (the AES-GCM tags authenticate it);
 * a message that does not open is dropped. `t` is never used.
 */
class RaveMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val payload = decrypt(message.data["d"]) ?: return
        Notifier.show(applicationContext, payload)
    }

    private fun decrypt(d: String?): PushPayload? {
        if (d.isNullOrEmpty() || d.length > 8192) return null
        return try {
            val keys = PushKeys(applicationContext).load()
            if (keys == null) {
                // Keys gone (Keystore wiped): the server encrypts for keys this device lacks.
                keysLost()
                return null
            }
            val bytes = Base64.decode(d, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val plain = WebPushCrypto.decrypt(bytes, keys.privateKey, keys.publicPoint, keys.authSecret)
            PushPayload.parse(String(plain, Charsets.UTF_8))
        } catch (e: Exception) {
            Log.w(TAG, "Push message not readable: ${e.javaClass.simpleName}")
            null
        }
    }

    /** A rotated token: the page must hand the server a new registration (done on next app start). */
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) = tokenChanged(token)

    /** The same, from the newer registration API, should Firebase hand it out that way. */
    override fun onRegistered(token: String) = tokenChanged(token)

    private fun tokenChanged(token: String) {
        val prefs = Prefs(applicationContext)
        if (!prefs.pushEnabled) return
        // The token the app itself just asked for and registered is no rotation.
        if (prefs.pushTokenHash == PushRegistrar.tokenHash(token)) return
        prefs.reregisterPending = true
        PushEvents.tokenChanged?.invoke()
    }

    private fun keysLost() {
        val prefs = Prefs(applicationContext)
        if (!prefs.pushEnabled) return
        prefs.reregisterPending = true
        PushEvents.tokenChanged?.invoke()
    }

    companion object {
        private const val TAG = "RavePush"
    }
}

/** A running activity listens here to re-register at once (token rotated, keys lost). */
object PushEvents {
    @Volatile
    var tokenChanged: (() -> Unit)? = null
}
