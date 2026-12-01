FROM node:22-slim
ENV NODE_ENV=production PORT=7860 DATA_DIR=/tmp/castaway-data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN chown -R node:node /app
USER node
EXPOSE 7860
CMD ["node", "server.js"]
