# apiaight: the web app and a small Go server that serves it and proxies the APISIX Admin API.
#   docker build -t apiaight:local .
# Base images are pinned (the distroless one by digest: its tag carries no version).

FROM node:22.23.5-alpine3.24 AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
# The build puts LICENSE.txt and NOTICE.txt (from these) and THIRD-PARTY-LICENSES.txt in dist/.
COPY LICENSE NOTICE /src/
COPY web/ ./
RUN npm run build

FROM golang:1.27.3-alpine3.24 AS server
WORKDIR /src/server
COPY server/ ./
COPY --from=web /src/web/dist ./dist
# The Go runtime and standard library are linked in: their licence ships beside the others (embedded, served).
RUN cp "$(go env GOROOT)/LICENSE" ./dist/GO-LICENSE.txt
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/apiaight .

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=server /out/apiaight /apiaight
# Also served by the app, at /LICENSE.txt, /NOTICE.txt, /THIRD-PARTY-LICENSES.txt and /GO-LICENSE.txt (embedded in dist/).
COPY --from=server /src/server/dist/LICENSE.txt /src/server/dist/NOTICE.txt /src/server/dist/THIRD-PARTY-LICENSES.txt /src/server/dist/GO-LICENSE.txt /licenses/
USER nonroot:nonroot
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["/apiaight", "-healthcheck"]
ENTRYPOINT ["/apiaight"]
