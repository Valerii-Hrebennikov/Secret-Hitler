FROM node:24-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --omit=dev --workspace @sho/server --workspace @sho/shared

COPY apps/server apps/server
COPY packages/shared packages/shared

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node", "--experimental-strip-types", "apps/server/src/index.ts"]
