# Multi-stage native Blood production image (zero Node.js at runtime)
FROM ubuntu:24.04 AS builder

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl clang lld xz-utils \
    && rm -rf /var/lib/apt/lists/*

# Install official Blood toolchain
RUN curl -fsSL https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh | sh
ENV PATH="/root/.blood/bin:${PATH}"
ENV BLOOD_CC=clang
# Portable CPU target so the native binary runs cleanly across all Fly.io host CPUs
ENV BLOOD_CPU=generic

WORKDIR /src
COPY workspace.blood ./
COPY blood ./blood
COPY vendor ./vendor
COPY public ./public
COPY scripts/build.sh ./scripts/build.sh

RUN FORCE_REBUILD=1 sh scripts/build.sh

# Minimal runtime image (only libc + libm + single native Blood binary + prebuilt site assets)
FROM ubuntu:24.04 AS runtime

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 10001 appuser

WORKDIR /app
COPY --from=builder /src/target/mcmaster-server /app/mcmaster-server
COPY --from=builder /src/target/site /app/site

RUN mkdir -p /data && chown -R appuser:appuser /app /data
USER appuser

ENV PORT=3000
ENV SITE_DIR=/app/site
ENV CATALOG_DB=/data/catalog.sqlite

EXPOSE 3000
CMD ["/app/mcmaster-server"]
