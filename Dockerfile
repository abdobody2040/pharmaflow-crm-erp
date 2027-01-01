FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm install -g corepack@latest \
  && corepack pnpm install --frozen-lockfile \
  && corepack pnpm run build

# The running image has no build tools and no development packages.
FROM node:22-slim
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
COPY patches ./patches
RUN npm install -g corepack@latest \
  && corepack pnpm install --prod --frozen-lockfile \
  && npm uninstall -g corepack npm
COPY drizzle ./drizzle
COPY scripts ./scripts
COPY --from=build /app/dist ./dist
# Uploaded files. The volume in docker-compose.yml takes its owner from this directory.
RUN mkdir -p /data/uploads && chown node:node /data/uploads
ENV NODE_ENV=production STORAGE_DIR=/data/uploads
USER node
CMD ["node", "dist/index.js"]
