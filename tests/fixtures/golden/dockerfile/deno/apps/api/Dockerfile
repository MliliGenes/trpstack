FROM denoland/deno:alpine-2.9.8 AS build
USER root
WORKDIR /app
ENV DENO_DIR=/deno-dir
COPY apps/api/ ./
RUN mkdir -p /deno-dir && deno task build
FROM denoland/deno:alpine-2.9.8 AS runtime
USER root
WORKDIR /app
ENV DENO_DIR=/deno-dir
ENV DENO_NO_UPDATE_CHECK=1
COPY --from=build --chown=deno:deno /app /app
COPY --from=build --chown=deno:deno /deno-dir /deno-dir
USER deno
EXPOSE 3000
CMD ["task", "start"]