# =============================================================================
# Rave all-in-one: Rave and Dovecot 2.4 in one container, for Unraid, TrueNAS
# SCALE and other platforms where an app is a single image with a form of
# settings. See deploy/aio/README.md.
#
# Build from the repository root (this Dockerfile copies the stack's Dovecot
# config and start script, so the AIO and the stack never drift apart):
#
#   docker build -f deploy/aio/Dockerfile \
#     --build-arg RAVE_IMAGE=ghcr.io/henrikekblad/rave:0.10.2 -t rave-aio .
#
# RAVE_IMAGE is a published (or locally built) Rave image: only its binary
# and web app are taken, so nothing is compiled here. DOVECOT_IMAGE is the
# same Dovecot the stack runs (deploy/stack/docker-compose.yml); test.sh
# checks the two pins agree.
#
# Tika is not in this image (Java, large): run apache/tika beside it and set
# TIKA_URL.
# =============================================================================

ARG RAVE_IMAGE=ghcr.io/henrikekblad/rave:latest
ARG DOVECOT_IMAGE=dovecot/dovecot:2.4.5-root

FROM ${RAVE_IMAGE} AS rave

# ---------------------------------------------------------------------------
# The file system: Dovecot's image (Debian 13, Dovecot under /dovecot, tini,
# curl, nc) with Debian's security updates applied at build time (the weekly
# CI rebuild picks up new ones), plus Rave and the scripts.
# ---------------------------------------------------------------------------
FROM ${DOVECOT_IMAGE} AS rootfs

RUN apt-get update \
    && apt-get -y upgrade \
    && apt-get install -y --no-install-recommends ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

COPY --from=rave /app /app

# The stack's Dovecot configuration and start script, unchanged.
COPY deploy/stack/dovecot/dovecot.conf /etc/dovecot/dovecot.conf
COPY deploy/stack/dovecot/start.sh /usr/local/lib/rave-aio/dovecot-start.sh
COPY deploy/aio/rave-aio /usr/local/bin/rave-aio

# dovecot.conf reads the user list from /etc/dovecot/auth, and the IMAPS
# certificate from /etc/dovecot/ssl: both live on the data volume. The
# image's own certificate is the same in every copy of the image, so it is
# never used (rave-aio makes one per install on the first start).
RUN chmod 0755 /usr/local/bin/rave-aio \
    && rm -rf /etc/dovecot/auth /etc/dovecot/ssl \
    && ln -s /data/auth /etc/dovecot/auth \
    && ln -s /data/ssl /etc/dovecot/ssl \
    && mkdir -p /data

# ---------------------------------------------------------------------------
# The image: one flat copy of that file system. Starting from scratch drops
# the Dovecot image's VOLUME /srv/vmail, which would give every container an
# anonymous volume of its own (on Unraid inside docker.img, and a new one on
# each Edit/Apply). All data is on the one /data mount instead.
# ---------------------------------------------------------------------------
FROM scratch

COPY --from=rootfs / /

ARG RAVE_VERSION=unknown
ARG DOVECOT_VERSION=2.4.5
LABEL org.opencontainers.image.title="rave-aio" \
      org.opencontainers.image.description="Rave webmail with its Dovecot mail store in one container: one data folder, settings as environment variables. Attachment search with a separate apache/tika container (TIKA_URL)." \
      org.opencontainers.image.source="https://github.com/henrikekblad/rave" \
      org.opencontainers.image.url="https://rave.sensnology.se" \
      org.opencontainers.image.documentation="https://github.com/henrikekblad/rave/blob/main/deploy/aio/README.md" \
      org.opencontainers.image.version="${RAVE_VERSION}" \
      se.sensnology.rave.version="${RAVE_VERSION}" \
      se.sensnology.rave.dovecot-version="${DOVECOT_VERSION}"

ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/dovecot/bin:/dovecot/sbin \
    LC_ALL=C.UTF-8 \
    TZ=UTC \
    RAVE_AIO_VERSION=${RAVE_VERSION} \
    RAVE_AIO_DOVECOT_VERSION=${DOVECOT_VERSION}

# 3001: the web app (plain http; HTTPS from a reverse proxy).
# 993: IMAPS for other mail apps, only when published. Plain IMAP (143),
# LMTP, ManageSieve and the doveadm API stay inside the container.
EXPOSE 3001 993

# Rave's /api/health, and Dovecot's IMAP port when it is built in.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD ["/usr/local/bin/rave-aio", "health"]

# tini reaps and passes SIGTERM to rave-aio, which stops Rave, then Dovecot.
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/rave-aio"]
CMD ["start"]
