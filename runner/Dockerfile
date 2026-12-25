FROM node:20-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      gcc \
      g++ \
      openjdk-17-jdk-headless \
      python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY runner.js ./

RUN useradd --system --uid 10001 --create-home --home-dir /home/nexcode nexcode \
    && chown -R nexcode:nogroup /app /home/nexcode

USER 10001:10001

CMD ["node", "runner.js"]
