FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci --omit=dev

COPY public ./public
COPY server ./server
COPY shared ./shared
COPY data ./data
RUN node scripts/copy-vendor.js

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
