# Development image: dependencies only. The source tree is mounted as a volume at /app.
FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

EXPOSE 5173
