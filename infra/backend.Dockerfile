# Build context is the repo root (see docker-compose.yml)

# ---- stage 1: build the frontend ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY simulator/package.json simulator/
RUN npm ci
COPY frontend/ frontend/
RUN npm run build -w frontend

# ---- stage 2: runtime ----
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY simulator/package.json simulator/
RUN npm ci --omit=dev -w backend
COPY backend/ backend/
COPY --from=build /app/frontend/dist frontend/dist
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 3001
CMD ["node", "backend/src/server.js"]
