FROM node:24-alpine AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run copy:libredwg-wasm && npm run build

FROM nginxinc/nginx-unprivileged:1.31.4-alpine
USER root
RUN apk upgrade --no-cache
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /build/dist/cad-viewer-web/browser /usr/share/nginx/html
USER 101:101
EXPOSE 8080
