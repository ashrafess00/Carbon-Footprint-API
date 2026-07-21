FROM node:22-alpine

WORKDIR /app

# Install dependencies first for better layer caching.
COPY package*.json ./
RUN npm ci --omit=dev

# App source, import script and the ADEME CSV export.
COPY . .

EXPOSE 3000

# On start: import the CSV into Postgres (idempotent), then run the server.
CMD ["sh", "scripts/docker-entrypoint.sh"]
