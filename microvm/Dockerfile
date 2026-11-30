# Strands Decider on AWS Lambda MicroVMs (ARM64 Graviton, CPU inference).
# Lambda runs this Dockerfile during create-microvm-image, starts CMD, waits for the
# /ready hook, then snapshots memory and disk with the model already loaded.
FROM public.ecr.aws/lambda/microvms:al2023-minimal

RUN dnf install -y python3.12 python3.12-pip shadow-utils \
 && dnf clean all && rm -rf /var/cache/dnf \
 && useradd --system --create-home --uid 10001 decider \
 && mkdir -p /opt/hf /opt/decider \
 && chown decider /opt/hf /opt/decider

ENV PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/opt/hf \
    HF_HUB_DISABLE_TELEMETRY=1 \
    DECIDER_CHECKPOINT=/opt/decider/checkpoint

# CPU-only torch for aarch64 from the PyTorch index (no CUDA wheels), then the locked deps.
COPY requirements.txt /app/requirements.txt
RUN python3.12 -m venv /opt/venv \
 && pip install --index-url https://download.pytorch.org/whl/cpu torch==2.13.0+cpu \
 && pip install -r /app/requirements.txt

# Bake the weights into the image, owned by the runtime user (no chown layer copying 4.6 GB).
# SKIP_PREFETCH=1 is for local dependency checks only.
ARG SKIP_PREFETCH=0
COPY prefetch.py /app/prefetch.py
USER decider
RUN if [ "$SKIP_PREFETCH" = "1" ]; then echo "skipping weight download"; else python /app/prefetch.py; fi

COPY app.py /app/app.py
ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
# fp32 (upstream CPU default) or bf16 (see app.py PRECISION).
ENV DECIDER_PRECISION=bf16
WORKDIR /app
EXPOSE 8080 9001
CMD ["python", "/app/app.py"]
