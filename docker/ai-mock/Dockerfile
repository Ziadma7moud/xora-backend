# A stand-in for the AI service: the same Prism mock as `npm run ai:mock`.
# The build context is the back-end folder (see docker-compose.yml).

# Stage 1: write the spec that Prism reads, with the same script as `npm run ai:mock`.
FROM node:26-alpine AS spec
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src/scripts/aiMockSpec.js src/scripts/
COPY docs/api/ai-service.yaml docs/api/
RUN node src/scripts/aiMockSpec.js

# Stage 2: Prism and that one file.
FROM node:26-alpine
# One of Prism's dependencies reports each install to a statistics service unless told not to.
ENV SCARF_ANALYTICS=false
# Keep this version the same as in the "ai:mock" script of package.json.
RUN npm install --global @stoplight/prism-cli@5.16.0 && npm cache clean --force

# Prism refuses a request body over 10 MB and needs about 1 GB of memory to read 10 MB. The API
# sends all views of a visit in one request, so real X-rays would fail. See patch-prism.mjs.
# The build stops if a newer Prism no longer has the line to change.
COPY docker/ai-mock/patch-prism.mjs /tmp/
RUN node /tmp/patch-prism.mjs "$(npm root --global)/@stoplight/prism-cli/node_modules/@stoplight/prism-http-server/dist/server.js" \
  && rm /tmp/patch-prism.mjs

WORKDIR /app
COPY --from=spec /app/.tmp/ai-service.mock.json ./

USER node
EXPOSE 4020

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:4020/health || exit 1

# --host 0.0.0.0: by default Prism answers only inside its own container.
CMD ["prism", "mock", "ai-service.mock.json", "--host", "0.0.0.0", "--port", "4020"]
