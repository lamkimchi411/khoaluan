FROM node:24-bookworm-slim AS frontend-build
WORKDIR /frontend
COPY frontend/package.json ./package.json
RUN npm install
COPY frontend ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app/backend
RUN apt-get update && apt-get install -y python3 python3-venv libatomic1 && rm -rf /var/lib/apt/lists/*
COPY backend/package.json ./package.json
RUN npm install --omit=dev
COPY backend/python/requirements.txt ./python/requirements.txt
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r python/requirements.txt && /opt/venv/bin/playwright install --with-deps chromium
ENV PATH="/opt/venv/bin:$PATH"
COPY backend/server ./server
COPY backend/python ./python
COPY backend/sql ./sql
COPY --from=frontend-build /frontend/dist /app/frontend/dist
EXPOSE 3001
CMD ["sh", "-c", "/opt/venv/bin/python python/service.py & exec node server/index.js"]
