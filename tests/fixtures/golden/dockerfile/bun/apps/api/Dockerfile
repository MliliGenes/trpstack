FROM oven/bun:1.4.5-alpine AS build
WORKDIR /app
COPY apps/api/ ./
RUN bun install
RUN bun run --if-present build
RUN rm -rf node_modules && bun install --production
FROM oven/bun:1.4.5-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=bun:bun /app /app
USER bun
EXPOSE 3000
CMD ["bun", "run", "start"]