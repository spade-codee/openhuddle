# Builds the web client and runs the app server (token API + static files).
FROM node:25-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY server/package.json server/
COPY web/package.json web/
COPY desktop/package.json desktop/
RUN npm ci --workspace server --workspace web --include-workspace-root || npm install --workspace server --workspace web --include-workspace-root
COPY server server
COPY web web
RUN npm run build -w web

FROM node:25-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/package.json server/package.json
COPY --from=build /app/server/src server/src
COPY --from=build /app/web/dist web/dist
EXPOSE 3000
# Scheduled-meeting settings are saved here (see DATA_DIR)
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data
USER node
CMD ["node", "server/src/index.js"]
