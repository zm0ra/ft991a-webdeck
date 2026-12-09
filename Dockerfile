# Build the static application inside a multi-architecture Linux image.
FROM golang:1.26.2-bookworm AS clock-build
WORKDIR /src
COPY deploy/clock.go ./clock.go
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /ftclock ./clock.go

FROM node:22.17.0-bookworm-slim AS app-build
ARG TARGETARCH
ARG ZIG_VERSION=0.16.0
ENV PATH="/usr/local/go/bin:/opt/zig:/usr/local/bin:${PATH}" \
    ZIG_GLOBAL_CACHE_DIR=/tmp/zig-cache
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl python3 xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && case "${TARGETARCH}" in \
      amd64) zig_arch=x86_64; zig_sha256=70e49664a74374b48b51e6f3fdfbf437f6395d42509050588bd49abe52ba3d00 ;; \
      arm64) zig_arch=aarch64; zig_sha256=ea4b09bfb22ec6f6c6ceac57ab63efb6b46e17ab08d21f69f3a48b38e1534f17 ;; \
      *) echo "Unsupported build architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && curl --fail --location --silent --show-error --retry 5 --retry-all-errors \
      --retry-delay 2 --connect-timeout 10 --max-time 300 \
      "https://ziglang.org/download/${ZIG_VERSION}/zig-${zig_arch}-linux-${ZIG_VERSION}.tar.xz" \
      --output /tmp/zig.tar.xz \
    && echo "${zig_sha256}  /tmp/zig.tar.xz" | sha256sum --check --status \
    && mkdir -p /opt/zig \
    && tar -xJf /tmp/zig.tar.xz --directory /opt/zig --strip-components=1 \
    && rm /tmp/zig.tar.xz \
    && test "$(/opt/zig/zig version)" = "${ZIG_VERSION}" \
    && corepack enable \
    && corepack prepare pnpm@9.12.0 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm fetch --frozen-lockfile

COPY . .
COPY --from=clock-build /usr/local/go /usr/local/go
RUN pnpm install --offline --frozen-lockfile
RUN pnpm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=clock-build /ftclock /usr/local/bin/ftclock
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=app-build /app/build/ /usr/share/nginx/html/
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/bin/sh", "-c", "/usr/local/bin/ftclock & exec nginx -g 'daemon off;'"]
