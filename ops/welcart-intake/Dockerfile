FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chmod=0444 intake.cjs .
USER node
CMD ["node", "intake.cjs"]
