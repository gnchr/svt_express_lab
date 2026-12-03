FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY app.js server.js ./
COPY db/ ./db/
COPY public/ ./public/

USER node
CMD ["sh", "-ec", "node db/init.js && exec node server.js"]
