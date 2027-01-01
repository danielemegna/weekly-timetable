FROM node:22.24.0-slim

WORKDIR /app

COPY package.json .
RUN yarn install --prod

COPY . .
CMD ["yarn", "start"]
