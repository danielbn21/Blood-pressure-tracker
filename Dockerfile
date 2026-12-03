FROM node:24-alpine
WORKDIR /app
COPY server.js ./
COPY public ./public
ENV DB=/data/bp.db
VOLUME /data
EXPOSE 3000
CMD ["node","--no-warnings","server.js"]
