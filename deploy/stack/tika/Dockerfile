# Tika with OCR for the Rave stack (compose.ocr.yml builds it): the "full"
# image has Tesseract, but only its deu, eng, fra, ita, jpn and spa language
# data. This adds the languages in TIKA_OCR_LANGS (Tesseract codes joined
# with '+', e.g. swe+eng+deu) from the distribution's tesseract-ocr-<code>
# packages, and bakes them into the Tika config (tika-config-ocr.xml).
#
#   docker compose build tika     (after changing TIKA_OCR_LANGS)
ARG TIKA_BASE=apache/tika:3.4.0.0-full
FROM ${TIKA_BASE}

ARG TIKA_OCR_LANGS=swe+eng

USER root
COPY install-ocr-langs.sh /usr/local/bin/install-ocr-langs
COPY tika-config-ocr.xml /tika-config-ocr.xml.in
RUN sh /usr/local/bin/install-ocr-langs "$TIKA_OCR_LANGS" \
 && sed "s/@TIKA_OCR_LANGS@/$TIKA_OCR_LANGS/" /tika-config-ocr.xml.in >/tika-config-ocr.xml \
 && rm /tika-config-ocr.xml.in \
 && chmod 0644 /tika-config-ocr.xml

# The base image's unprivileged user.
USER 35002
