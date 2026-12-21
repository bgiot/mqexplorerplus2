FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends unzip ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /work
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 MQIJS_NOREDIST=1 CI=true
COPY . .
RUN corepack pnpm install --frozen-lockfile --filter "!@mqx/desktop"
# Uses .mq-cache/ from the build context when present, else downloads the pinned package.
RUN node scripts/fetch-mq-client.mjs linux-x64
# Same library selection the app gives its MQ workers (ARC-025).
ENV MQIJS_PREFER_INSTALLED_LIBRARY=1 \
    LD_LIBRARY_PATH=/work/apps/desktop/resources/mq-client/linux-x64/lib64
CMD ["corepack", "pnpm", "test:integration"]
