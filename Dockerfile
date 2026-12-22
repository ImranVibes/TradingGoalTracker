FROM node:20-alpine AS base

FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json pnpm-lock.yaml* ./
RUN corepack enable pnpm && pnpm i --frozen-lockfile

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p /app/public

ENV NEXT_TELEMETRY_DISABLED=1
ENV STANDALONE=1
RUN corepack enable pnpm && pnpm run build

FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache python3 py3-pip py3-pandas py3-numpy git ca-certificates \
 && python3 -m venv --system-site-packages /opt/po-venv \
 && /opt/po-venv/bin/pip install --no-cache-dir pocketoptionapi-async "websockets>=12,<14" \
 && /opt/po-venv/bin/pip install --no-cache-dir "git+https://github.com/cleitonleonel/pyquotex.git" \
 && /opt/po-venv/bin/python -c "import pocketoptionapi_async, pyquotex, aiohttp, websockets, loguru; print('WS:', websockets.__version__)"

ENV PO_PYTHON_PATH=/opt/po-venv/bin/python
ENV QX_PYTHON_PATH=/opt/po-venv/bin/python

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
RUN mkdir -p /app/data && chown -R nextjs:nodejs /app/data

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
