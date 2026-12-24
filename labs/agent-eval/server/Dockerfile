# Ảnh chạy bộ eval trên máy chủ (xem README.md của labs/agent-eval, mục "Chạy trên máy chủ"). Dựng từ gốc kho.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 git curl procps lsof xvfb xauth ca-certificates fonts-dejavu-core \
      libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6 libdrm2 libatk-bridge2.0-0 libcups2 && rm -rf /var/lib/apt/lists/*
WORKDIR /kho
COPY . .
RUN npm ci --no-audit --no-fund && node node_modules/electron/install.js && test -x node_modules/electron/dist/electron
# trong container không có user namespace cho sandbox của Chromium; bọc electron: màn hình ảo + --no-sandbox
RUN mkdir -p /opt/electron-boc && printf '#!/bin/sh\nexec xvfb-run -a /kho/node_modules/electron/dist/electron --no-sandbox --disable-gpu "$@"\n' > /opt/electron-boc/electron && chmod +x /opt/electron-boc/electron
ENV ELECTRON_OVERRIDE_DIST_PATH=/opt/electron-boc LANG=C.UTF-8
RUN mkdir -p /ra && chown node:node /ra
USER node
ENTRYPOINT ["node", "labs/agent-eval/run.mjs"]
