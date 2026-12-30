# Build: native server, static pages, WASM viewer and a ready-made catalog database.
FROM debian:13-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates clang curl git lld \
    && rm -rf /var/lib/apt/lists/*

# Same release as package.lock.
ENV BLOOD_VERSION=0.0.28
RUN curl -fsSL "https://raw.githubusercontent.com/anomalyco/blood/v${BLOOD_VERSION}/tools/install/install.sh" | sh
ENV PATH="/root/.blood/bin:${PATH}" BLOOD_CC=clang
# Fly hosts differ, so do not tune the binary for the build machine.
ENV BLOOD_CPU=generic

WORKDIR /src
# A step of its own, so the packages are only downloaded again when these files change.
COPY workspace.blood package.lock ./
COPY vendor ./vendor
COPY blood/cad3d/package.blood ./blood/cad3d/
COPY blood/catalog/package.blood ./blood/catalog/
COPY blood/diner/package.blood ./blood/diner/
COPY blood/lettering/package.blood ./blood/lettering/
COPY blood/server/package.blood ./blood/server/
COPY blood/solid/package.blood ./blood/solid/
COPY blood/ssg/package.blood ./blood/ssg/
RUN blood pkg fetch
COPY . .
# Public address for the sitemap, canonical links and link previews. Keep it equal to HOST in alchemy.run.ts.
ARG SITE_ORIGIN=https://mcmaster.ericc.ch
RUN SITE_ORIGIN="$SITE_ORIGIN" sh scripts/build.sh

# Seed here rather than on first boot: a small Fly machine gets 5 s of CPU burst and is then throttled
# to 1/16 of a core, which would stretch seeding a million rows to minutes.
RUN sh scripts/seed.sh /src/seed/catalog.sqlite

FROM debian:13-slim
RUN useradd --system app
WORKDIR /app
COPY --from=builder /src/target/mcdonnell-server ./
COPY --from=builder /src/target/site ./site
COPY --from=builder /src/seed ./seed
COPY scripts/entrypoint.sh ./

ENV PORT=3000 SITE_DIR=/app/site CATALOG_DB=/data/catalog.sqlite
EXPOSE 3000
CMD ["sh", "/app/entrypoint.sh"]
