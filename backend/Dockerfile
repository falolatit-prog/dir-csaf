FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 DIRCSAF_BIND=0.0.0.0 PORT=8765 DIRCSAF_MODE=production DIRCSAF_DB=/data/dircsaf.db DIRCSAF_USERS_FILE=/secrets/users.json
WORKDIR /app
ARG ENABLE_VISION=0
COPY requirements.txt requirements-vision.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --system --uid 10001 --create-home dircsaf && mkdir /data /secrets && chown -R dircsaf:dircsaf /data /secrets
RUN if [ "$ENABLE_VISION" = "1" ]; then pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu 'torch>=2.6,<3' 'torchvision>=0.21,<1' && pip install --no-cache-dir -r requirements-vision.txt; fi
COPY *.py ./
USER 10001
EXPOSE 8765
CMD ["python","server.py"]
