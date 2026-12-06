package se.sensnology.rave.core

import java.util.Locale

/** Limits and checks for files shared into the app; the same limits as Rave's web share target. */
object AttachmentGuard {
    const val MAX_FILES = 10
    const val MAX_FILE_BYTES = 25L * 1024 * 1024
    const val MAX_TOTAL_BYTES = 50L * 1024 * 1024
    const val MAX_NAME = 200

    enum class Rejection { SCHEME, OWN_PROVIDER, COUNT, SIZE, UNREADABLE }

    /**
     * Whether a shared URI may be read: only `content:` URIs, and none from this app's own
     * providers (a share must not make the app read its own private files).
     */
    fun checkUri(scheme: String?, authority: String?, packageName: String): Rejection? {
        if (scheme?.lowercase(Locale.ROOT) != "content") return Rejection.SCHEME
        val a = authority?.lowercase(Locale.ROOT) ?: return Rejection.SCHEME
        val own = packageName.lowercase(Locale.ROOT)
        if (a == own || a.startsWith("$own.")) return Rejection.OWN_PROVIDER
        return null
    }

    /** Whether one more file of [size] bytes fits after [count] files of [total] bytes. */
    fun checkSize(count: Int, total: Long, size: Long): Rejection? = when {
        count >= MAX_FILES -> Rejection.COUNT
        size > MAX_FILE_BYTES || total + size > MAX_TOTAL_BYTES -> Rejection.SIZE
        else -> null
    }

    /** A display name without path parts or control characters. */
    fun safeName(name: String?, fallback: String = "file"): String {
        val base = name.orEmpty().substringAfterLast('/').substringAfterLast('\\')
            .filterNot { it.isISOControl() }.trim().trimStart('.')
        return base.take(MAX_NAME).ifEmpty { fallback }
    }

    /** A MIME type of the form `type/subtype`, else `application/octet-stream`. */
    fun safeType(type: String?): String {
        val t = type?.trim()?.lowercase(Locale.ROOT).orEmpty()
        return if (Regex("^[a-z0-9.+-]+/[a-z0-9.+-]+$").matches(t)) t else "application/octet-stream"
    }
}
