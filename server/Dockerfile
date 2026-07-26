FROM node:22-alpine AS build

WORKDIR /app

COPY server/package.json server/package-lock.json ./
RUN npm ci

COPY server/tsconfig.json ./
COPY server/*.ts ./
RUN npm run build

FROM node:22-alpine

ENV NODE_ENV=production
ENV BFF_HOST=0.0.0.0
ENV BFF_PORT=3000

WORKDIR /app

COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node
EXPOSE 3000

CMD ["node", "dist/index.js"]
