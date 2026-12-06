package se.sensnology.rave.core

/**
 * Main-frame load errors from the WebView: which ones are worth trying again a moment later (a
 * network switch, DNS not answering yet on the new network) and a short name for the error screen
 * and the log.
 */
object LoadError {
    // android.webkit.WebViewClient's codes, here so the logic runs in JVM tests.
    const val ERROR_UNKNOWN = -1
    const val ERROR_HOST_LOOKUP = -2
    const val ERROR_CONNECT = -6
    const val ERROR_IO = -7
    const val ERROR_TIMEOUT = -8
    const val ERROR_FAILED_SSL_HANDSHAKE = -11

    /** Chromium net errors that mean "the network, not the server or the page". */
    private val TRANSIENT_NET = setOf(
        "ERR_NETWORK_CHANGED",
        "ERR_INTERNET_DISCONNECTED",
        "ERR_NAME_NOT_RESOLVED",
        "ERR_NAME_RESOLUTION_FAILED",
        "ERR_ADDRESS_UNREACHABLE",
        "ERR_TIMED_OUT",
        "ERR_NETWORK_IO_SUSPENDED",
        "ERR_EMPTY_RESPONSE",
        "ERR_SOCKET_NOT_CONNECTED",
        "ERR_PROXY_CONNECTION_FAILED",
        "ERR_QUIC_PROTOCOL_ERROR",
        "ERR_HTTP2_PING_FAILED",
        "ERR_HTTP2_PROTOCOL_ERROR",
    )

    private val TRANSIENT_CODES = setOf(ERROR_HOST_LOOKUP, ERROR_CONNECT, ERROR_IO, ERROR_TIMEOUT)

    private val NET_NAME = Regex("ERR_[A-Z0-9_]+")

    /** The Chromium error name in a WebView error description ("net::ERR_NETWORK_CHANGED"), if any. */
    fun netName(description: CharSequence?): String? = description?.let { NET_NAME.find(it)?.value }

    fun isTransient(code: Int, description: CharSequence?): Boolean {
        val name = netName(description)
        if (name != null) return name in TRANSIENT_NET || name.startsWith("ERR_CONNECTION_")
        return code in TRANSIENT_CODES
    }

    /** What to show and log: the net error name, else the WebView code's name. */
    fun label(code: Int, description: CharSequence?): String = netName(description) ?: when (code) {
        ERROR_HOST_LOOKUP -> "ERROR_HOST_LOOKUP"
        ERROR_CONNECT -> "ERROR_CONNECT"
        ERROR_IO -> "ERROR_IO"
        ERROR_TIMEOUT -> "ERROR_TIMEOUT"
        ERROR_FAILED_SSL_HANDSHAKE -> "ERROR_FAILED_SSL_HANDSHAKE"
        ERROR_UNKNOWN -> "ERROR_UNKNOWN"
        else -> "ERROR $code"
    }
}

/** The default network as the error screen names it ("VPN over mobile data, validated"). */
data class NetworkInfo(
    val wifi: Boolean = false,
    val cellular: Boolean = false,
    val ethernet: Boolean = false,
    val vpn: Boolean = false,
    val validated: Boolean = false,
    val dnsServers: List<String> = emptyList(),
) {
    fun describe(): String {
        val under = listOfNotNull(
            "Wi-Fi".takeIf { wifi },
            "mobile data".takeIf { cellular },
            "Ethernet".takeIf { ethernet },
        ).joinToString("+")
        val kind = when {
            vpn && under.isNotEmpty() -> "VPN over $under"
            vpn -> "VPN"
            under.isNotEmpty() -> under
            else -> "other network"
        }
        val dns = if (dnsServers.isEmpty()) "no DNS" else "DNS ${dnsServers.joinToString(", ")}"
        return "$kind, ${if (validated) "validated" else "not validated"}, $dns"
    }

    /** Whether going from [old] to this is worth a new try: other kind of network, validated now, other DNS. */
    fun isChangeFrom(old: NetworkInfo?): Boolean =
        old == null ||
            wifi != old.wifi || cellular != old.cellular || ethernet != old.ethernet || vpn != old.vpn ||
            (validated && !old.validated) ||
            dnsServers != old.dnsServers
}

/**
 * When to load Rave again after a main-frame load failed. Pure state; the activity runs the
 * timers, the reachability probe and the WebView.
 *
 * - A transient error during a load is retried silently after [silentDelaysMs] before the error
 *   screen shows.
 * - While the error screen shows, the activity tries again (probe first, then reload) when the
 *   network changes, when the app comes to the foreground, and after [autoDelaysMs] (backoff,
 *   at most [maxAutoTries] in a row; a network change or the foreground starts over).
 * - When the app's own request reaches the server ([onProbe] true) but the WebView still fails
 *   [recreateAfter] times, the WebView is recreated: its network state (host cache, sockets on
 *   the old network) is stale.
 */
class Reconnect(
    private val silentDelaysMs: List<Long> = listOf(1_000L, 3_000L),
    private val autoDelaysMs: List<Long> = listOf(2_000L, 5_000L, 10_000L, 30_000L, 60_000L),
    private val maxAutoTries: Int = 10,
    private val recreateAfter: Int = 2,
) {
    sealed interface OnError {
        data class RetrySilently(val delayMs: Long) : OnError
        data object Recreate : OnError
        data object ShowError : OnError
    }

    private var silent = 0
    private var auto = 0
    private var failsWhileReachable = 0
    private var reachable = false

    /** A main-frame load failed. */
    fun onLoadError(transient: Boolean): OnError {
        if (reachable) {
            failsWhileReachable++
            if (failsWhileReachable >= recreateAfter) {
                failsWhileReachable = 0
                reachable = false
                silent = 0
                return OnError.Recreate
            }
        }
        if (transient && silent < silentDelaysMs.size) return OnError.RetrySilently(silentDelaysMs[silent++])
        silent = 0
        return OnError.ShowError
    }

    /** A page of Rave loaded: everything starts over. */
    fun onLoaded() {
        silent = 0
        auto = 0
        failsWhileReachable = 0
        reachable = false
    }

    /** The app's own request to the server: [ok] when it got an HTTP answer. */
    fun onProbe(ok: Boolean) {
        reachable = ok
        if (!ok) failsWhileReachable = 0
    }

    /** A new network, the app in the foreground, or the user's "Try again": the backoff starts over. */
    fun restartBackoff() {
        auto = 0
        silent = 0
    }

    /** The delay before the next automatic try while the error screen shows, or null to stop. */
    fun nextAutoDelay(): Long? {
        if (auto >= maxAutoTries) return null
        return autoDelaysMs[minOf(auto++, autoDelaysMs.size - 1)]
    }
}
