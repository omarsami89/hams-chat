# Multi-stage Dockerfile: Builds React PWA + Runs Node.js E2EE Backend
FROM node:22-alpine AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app/server
ENV NODE_ENV=production
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY --from=client-builder /app/client/dist /app/client/dist

RUN mkdir -p /app/data/uploads
ENV DATA_DIR=/app/data
ENV CLIENT_DIST_DIR=/app/client/dist
ENV PORT=3001

EXPOSE 3001
CMD ["node", "src/index.js"]
