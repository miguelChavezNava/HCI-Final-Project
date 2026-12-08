# Build dist on the development/CI machine with the repository's pinned toolchain first.
# The production API uses Node built-ins; SDK DLLs and the USB reader stay on the laptop.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
COPY dist ./dist
COPY server ./server
COPY relay ./relay
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production PORT=3000 DATA_FILE=/data/participants.json FACILITATOR_LOCAL_ACCESS=0 HANDPRINT_DEVICE_MODE=remote HANDPRINT_ALLOW_ESTIMATES=1 HANDPRINT_SAMPLE_WITHIN_BAND=1 HANDPRINT_AUTOMATIC_STATION=1 HANDPRINT_ALLOW_TEST=0
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server/index.js"]
