FROM node:22-alpine AS builder
WORKDIR /app

COPY web/package*.json ./web/
RUN cd web && npm ci
COPY web/ ./web/
ARG VITE_BASE_PATH=/
ARG VITE_API_BASE_URL=
ENV VITE_BASE_PATH=$VITE_BASE_PATH
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN cd web && npm run build

COPY server/package*.json ./server/
RUN cd server && npm ci
COPY server/ ./server/
RUN cd server && npm run build

FROM node:22-alpine
WORKDIR /app/server
ENV NODE_ENV=production
ENV PORT=8080

RUN mkdir -p /app/server /app/web && chown -R node:node /app
USER node

COPY --from=builder --chown=node:node /app/server/package*.json ./
RUN npm ci --omit=dev
COPY --from=builder --chown=node:node /app/server/dist ./dist
COPY --from=builder --chown=node:node /app/server/schema.sql ./schema.sql
COPY --from=builder --chown=node:node /app/web/dist ../web/dist

EXPOSE 8080
CMD ["node", "dist/index.js"]
