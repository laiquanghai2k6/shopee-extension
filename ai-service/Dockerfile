FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
WORKDIR /app
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir numpy transformers==5.20.2 safetensors fastapi uvicorn faiss-cpu prometheus-client
COPY server.py ./server.py
COPY signals.py aspects.py aspect_transformer.py review_risk.py review_relevance.py relevance_model.py review_chat.py product_chat.py review_statistics.py report_details.py ./
EXPOSE 9000
CMD ["python", "server.py"]
