# AppNexa Payment Server — production image (zero runtime dependencies)
FROM node:20-alpine AS base
RUN apk add --no-cache tini && addgroup -S appnexa && adduser -S -G appnexa appnexa
WORKDIR /app
ENV NODE_ENV=production

# dependencies: none to install (zero-dependency runtime) — copy sources only
COPY package.json ./
COPY src/ ./src/
COPY public/ ./public/
COPY database/ ./database/
COPY scripts/ ./scripts/
COPY docs/ ./docs/

RUN mkdir -p storage/evidence storage/invoices logs backups \
 && chown -R appnexa:appnexa /app
USER appnexa

EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=6s --start-period=10s --retries=3 \
  CMD node scripts/health-check.js http://localhost:8787 || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/index.js"]
