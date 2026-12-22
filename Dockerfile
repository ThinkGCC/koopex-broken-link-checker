FROM apify/actor-node:20 AS builder

COPY package*.json ./
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM apify/actor-node:20

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /usr/src/app/dist ./dist
COPY .actor ./.actor

USER myuser
CMD ["npm", "start"]
