FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /mock
RUN pip install --no-cache-dir fastapi==0.115.12 "uvicorn[standard]==0.34.2"
COPY mock_services.py .
CMD ["sh", "-c", "uvicorn mock_services:app --host 0.0.0.0 --port ${PORT:-8080}"]
