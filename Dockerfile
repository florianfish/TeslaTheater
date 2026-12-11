# syntax=docker/dockerfile:1

# --- Étape 1 : build ---
FROM node:24-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

COPY . .

# Front Vite (dist/) et serveur Express empaqueté (dist/server.cjs)
RUN npm run build

# --- Étape 2 : exécution ---
FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data

# ffmpeg : détail son / vidéo des films (ffprobe) et conversion du son AC3/DTS en AAC à la lecture
RUN apk add --no-cache ffmpeg

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps && npm cache clean --force

COPY --from=builder /app/dist ./dist
# Version de l'add-on (affichée dans l'interface et /api/health)
COPY tesla-iptv/config.yaml ./tesla-iptv/config.yaml

EXPOSE 3000

# wget : fourni par BusyBox dans l'image Alpine
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:${PORT}/api/health || exit 1

CMD ["node", "dist/server.cjs"]
