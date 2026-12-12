# apiaight: the web app and a small Go server that serves it and proxies the APISIX Admin API.
#   docker build -t apiaight:local .
#   docker buildx build --platform linux/amd64,linux/arm64 .   (what a release publishes)
# Base images are pinned (the distroless one by digest: its tag carries no version, and the digest
# names every platform's image). The web app and the server are built on the build machine's own
# platform: the web build is the same for every platform, and Go cross-compiles the server for the
# target's, so no stage runs under emulation.

FROM --platform=$BUILDPLATFORM node:22.23.5-alpine3.24 AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
# The build puts LICENSE.txt and NOTICE.txt (from these) and THIRD-PARTY-LICENSES.txt in dist/.
COPY LICENSE NOTICE /src/
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27.3-alpine3.24 AS server
ARG TARGETOS TARGETARCH
WORKDIR /src/server
# The module download is its own layer: it is redone only when go.mod or go.sum changes.
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
COPY --from=web /src/web/dist ./dist
# The Go runtime and standard library are linked in: their licence ships beside the others (embedded, served).
RUN cp "$(go env GOROOT)/LICENSE" ./dist/GO-LICENSE.txt
# golang.org/x/crypto is linked in too. Its licence is Go's, so GO-LICENSE.txt covers it; the build fails if that changes.
RUN cmp "$(go list -m -f '{{.Dir}}' golang.org/x/crypto)/LICENSE" ./dist/GO-LICENSE.txt
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/apiaight .

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=server /out/apiaight /apiaight
# Also served by the app, at /LICENSE.txt, /NOTICE.txt, /THIRD-PARTY-LICENSES.txt and /GO-LICENSE.txt (embedded in dist/).
COPY --from=server /src/server/dist/LICENSE.txt /src/server/dist/NOTICE.txt /src/server/dist/THIRD-PARTY-LICENSES.txt /src/server/dist/GO-LICENSE.txt /licenses/
USER nonroot:nonroot
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["/apiaight", "-healthcheck"]
ENTRYPOINT ["/apiaight"]
