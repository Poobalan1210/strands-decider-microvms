"""Build time only: download the decider checkpoint and its pinned base weights.

Runs as a Dockerfile step during the MicroVM image build, so the weights live on the
image's disk and no launched MicroVM downloads anything.
"""

from __future__ import annotations

import os

from huggingface_hub import snapshot_download
from strands_decider.modeling import StrandsDeciderConfig, base_revision, config_path

REPO = os.environ.get("DECIDER_REPO", "StrandsAgents/strands-decider-2B-qwen3.5-v1-2610")
# Pinned so every build serves the same weights: the Hub's `main` on 2026-10-09.
REVISION = os.environ.get("DECIDER_REVISION", "216d1ccb46a9e9b036eb9187b248db98480f77d4")
CHECKPOINT = os.environ.get("DECIDER_CHECKPOINT", "/opt/decider/checkpoint")


def main() -> None:
    path = snapshot_download(
        REPO, revision=REVISION, local_dir=CHECKPOINT, ignore_patterns=["eval/*", "training/*"]
    )
    config = StrandsDeciderConfig.from_json(config_path(path))
    # The same revision StrandsDeciderModel.load resolves (config, else provenance.json).
    revision = base_revision(path, config)
    print(f"checkpoint {REPO}@{REVISION} -> {path}")
    print(f"base model {config.base_model}@{revision}")
    snapshot_download(config.base_model, revision=revision)


if __name__ == "__main__":
    main()
