# ---- build ----
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Puppeteer's bundled Chromium is not used: the runtime image ships its own.
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY web ./web
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    CHROME_EXECUTABLE_PATH=/usr/bin/chromium

# Chromium plus the font/render libs WhatsApp Web needs to paint the QR canvas.
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      ca-certificates \
      fonts-liberation \
      fonts-noto-color-emoji \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 \
      dumb-init \
    && apt-get clean \
    && find /var/lib/apt/lists -mindepth 1 -delete

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
COPY package.json ./

# Non-root. Session and media live on named volumes owned by this user.
RUN useradd --create-home --shell /usr/sbin/nologin gateway \
    && mkdir -p /app/.wwebjs_auth /app/media \
    && chown -R gateway:gateway /app
USER gateway

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# dumb-init reaps the zombie Chromium processes Puppeteer leaves behind.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/src/index.js"]
