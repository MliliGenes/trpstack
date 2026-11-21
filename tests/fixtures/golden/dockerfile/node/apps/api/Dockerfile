FROM node:26.13.1-alpine3.23 AS build
WORKDIR /app
COPY apps/api/ ./
RUN npm install --no-audit --no-fund
RUN npm run build --if-present
RUN npm prune --omit=dev --no-audit --no-fund
FROM node:26.13.1-alpine3.23 AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
CMD ["npm", "run", "start"]