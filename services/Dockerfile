FROM node:22-alpine
WORKDIR /app
COPY services ./services
RUN mkdir /data && chown node:node /data
USER node
CMD ["node", "services/gateway.mjs"]
