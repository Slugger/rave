package se.sensnology.rave.push

import android.content.Context
import android.os.Build
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject
import se.sensnology.rave.BuildConfig
import se.sensnology.rave.Prefs
import se.sensnology.rave.core.BridgeProtocol
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/**
 * Registration for native push: FCM token → relay `POST /v1/push/register` → `push_ref`, then the
 * page hands `{device_id, push_ref, p256dh, auth, name}` to its Rave server. Blocking: call off the
 * main thread.
 *
 * The token is asked for with `getToken`/`deleteToken`, deprecated in favour of `register`, which
 * hands the token only to the service later; this flow needs it at once to register at the relay.
 */
@Suppress("DEPRECATION")
object PushRegistrar {
    private const val TAG = "RavePush"
    private const val TIMEOUT_S = 30L

    enum class Unavailable { NOT_BUILT, NO_PLAY_SERVICES, NO_RELAY }

    /** [error]: the relay's error code (`invalid_ref`...), when it sent one. */
    class Failure(message: String, val error: String? = null) : Exception(message)

    /** Why push cannot work here, or null when it can (given a relay). */
    fun unavailable(context: Context, relayUrl: String?): Unavailable? = when {
        !BuildConfig.PUSH_CONFIGURED || FirebaseApp.getApps(context).isEmpty() -> Unavailable.NOT_BUILT
        GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(context) != ConnectionResult.SUCCESS ->
            Unavailable.NO_PLAY_SERVICES
        relayUrl == null -> Unavailable.NO_RELAY
        else -> null
    }

    /**
     * The `push-registration` bridge message for the page. [newToken] drops the FCM token first
     * (the relay or FCM no longer knows the old one), so FCM hands out a new one.
     */
    fun register(context: Context, relayUrl: String, newToken: Boolean = false): String {
        val prefs = Prefs(context)
        if (newToken) deleteToken(context)
        val token = try {
            Tasks.await(FirebaseMessaging.getInstance().token, TIMEOUT_S, TimeUnit.SECONDS)
        } catch (e: Exception) {
            throw Failure("no FCM token: ${e.javaClass.simpleName}")
        } ?: throw Failure("no FCM token")
        val pushRef = relayRegister(relayUrl, token)
        prefs.pushTokenHash = tokenHash(token)
        val keys = PushKeys(context).getOrCreate()
        return BridgeProtocol.pushRegistration(prefs.deviceId, pushRef, keys.p256dh, keys.auth, deviceName())
    }

    /** Drops the FCM token (push off, signed out, server changed); later wakes find no device. */
    fun deleteToken(context: Context) {
        Prefs(context).pushTokenHash = null
        if (!BuildConfig.PUSH_CONFIGURED || FirebaseApp.getApps(context).isEmpty()) return
        try {
            Tasks.await(FirebaseMessaging.getInstance().deleteToken(), TIMEOUT_S, TimeUnit.SECONDS)
        } catch (e: Exception) {
            Log.w(TAG, "FCM token not deleted: ${e.javaClass.simpleName}")
        }
    }

    private fun relayRegister(relayUrl: String, token: String): String {
        val conn = URL("$relayUrl/v1/push/register").openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.instanceFollowRedirects = false
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Accept", "application/json")
            conn.outputStream.use { it.write(JSONObject().put("v", 1).put("fcm_token", token).toString().toByteArray()) }
            val code = conn.responseCode
            val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText().take(64 * 1024) }.orEmpty()
            if (code !in 200..299) {
                val error = runCatching { JSONObject(body).optString("error") }.getOrNull().orEmpty()
                throw Failure("relay answered $code $error".trim(), error.ifEmpty { null })
            }
            val ref = runCatching { JSONObject(body).optString("push_ref") }.getOrNull()
            if (ref.isNullOrEmpty() || ref.length > 4096) throw Failure("relay sent no push_ref")
            return ref
        } finally {
            conn.disconnect()
        }
    }

    /** What is kept of a token: enough to tell a rotation from our own new token. */
    fun tokenHash(token: String): String =
        MessageDigest.getInstance("SHA-256").digest(token.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    /** "Pixel 8" style: shown on the server's list of push devices. */
    fun deviceName(): String {
        val model = Build.MODEL.orEmpty().trim()
        val maker = Build.MANUFACTURER.orEmpty().trim()
        val name = if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model"
        return name.trim().ifEmpty { "Android" }.take(80)
    }
}
