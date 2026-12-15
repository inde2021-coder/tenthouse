# DEVELOPER NOTE (हिंदी): Backend container image recipe।
# Base image, working directory, dependency install, source copy और runtime command तय करता है।
# Minimal trusted base image रखें; secrets build args/image layers में bake न करें।
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY src ./src
ENV NODE_ENV=production
EXPOSE 8080
USER node
CMD ["npm","start"]
