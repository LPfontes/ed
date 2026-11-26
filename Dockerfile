FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    ED_PORTA=3000 \
    ED_DADOS=/app/data
COPY package.json server.js ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- "http://127.0.0.1:3000${ED_BASE_PATH}/api/saude" || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
