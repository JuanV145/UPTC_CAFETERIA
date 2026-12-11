# Caddy with the rate-limit plugin (github.com/mholt/caddy-ratelimit). Multi-arch: amd64 and arm64.
FROM caddy:2.10-builder AS build
RUN xcaddy build --with github.com/mholt/caddy-ratelimit

FROM caddy:2.10
COPY --from=build /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
