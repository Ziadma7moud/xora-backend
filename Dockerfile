# The Xora API. docker-compose.yml builds and runs it.
FROM node:26-alpine

# .env.docker may override this: the seed runs only outside production.
ENV NODE_ENV=production
WORKDIR /app

# Dependencies first, so that a code change does not install them again.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Everything read at runtime: the code, the contract that requests are checked against,
# and the fonts of the PDFs.
COPY src ./src
COPY docs/api ./docs/api
COPY assets ./assets

# Uploaded X-rays and PDFs. A new volume mounted here takes this owner, so the app can write.
RUN mkdir uploads && chown node:node uploads

USER node
EXPOSE 5000

# Fails while the database is not connected (the endpoint answers 503).
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-5000}/api/health" || exit 1

CMD ["node", "src/server.js"]
