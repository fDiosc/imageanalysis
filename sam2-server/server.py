"""
SAM 2 Local Inference Server

Runs SAM 2.1 hiera_tiny on CPU for field polygon correction.
Supports:
  - /segment: Point-prompt segmentation (foreground/background points)
  - /segment-all: Automatic mask generation (segment everything)

Usage:
    python server.py
    # Server starts at http://localhost:8000
"""

import base64
import io
import os
import time
from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
import torch
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

CHECKPOINT_DIR = os.path.join(os.path.dirname(__file__), "checkpoints")
CHECKPOINT_PATH = os.path.join(CHECKPOINT_DIR, "sam2.1_hiera_tiny.pt")
MODEL_CFG = "configs/sam2.1/sam2.1_hiera_t.yaml"
DEVICE = "cpu"
PORT = int(os.environ.get("SAM2_PORT", "8000"))

# ---------------------------------------------------------------------------
# Global model references
# ---------------------------------------------------------------------------

predictor = None
mask_generator = None


def load_model():
    """Load SAM 2 model on CPU."""
    global predictor, mask_generator

    if not os.path.exists(CHECKPOINT_PATH):
        raise RuntimeError(
            f"Checkpoint not found at {CHECKPOINT_PATH}. "
            f"Run 'python download_checkpoint.py' first."
        )

    print(f"[SAM2] Loading model from {CHECKPOINT_PATH}...")
    print(f"[SAM2] Device: {DEVICE}")
    t0 = time.time()

    from sam2.build_sam import build_sam2
    from sam2.sam2_image_predictor import SAM2ImagePredictor
    from sam2.automatic_mask_generator import SAM2AutomaticMaskGenerator

    model = build_sam2(MODEL_CFG, CHECKPOINT_PATH, device=DEVICE)
    predictor = SAM2ImagePredictor(model)

    # Automatic mask generator - CPU-friendly settings
    mask_generator = SAM2AutomaticMaskGenerator(
        model=model,
        points_per_side=16,        # 256 points (vs 1024 default) for CPU
        pred_iou_thresh=0.7,
        stability_score_thresh=0.9,
        min_mask_region_area=500,
    )

    elapsed = time.time() - t0
    print(f"[SAM2] Model loaded in {elapsed:.1f}s (predictor + auto mask generator)")


# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Load model on startup."""
    load_model()
    yield


app = FastAPI(
    title="SAM 2 Local Server",
    description="Local SAM 2.1 inference for field correction",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Request/Response models
# ---------------------------------------------------------------------------

class SegmentRequest(BaseModel):
    image: str  # base64 encoded PNG
    point_coords: list[list[float]]  # [[x, y], ...]
    point_labels: list[int]  # 1 = foreground, 0 = background
    multimask: bool = True  # return multiple masks and pick best


class SegmentResponse(BaseModel):
    mask: list[bool]  # flattened boolean mask (row-major)
    width: int
    height: int
    score: float  # confidence score of selected mask
    inference_time_ms: float


class SegmentAllRequest(BaseModel):
    image: str  # base64 encoded PNG
    points_per_side: int = 16
    min_mask_region_area: int = 500
    max_masks: int = 20


class MaskInfo(BaseModel):
    id: int
    mask: list[bool]           # flattened boolean mask
    bbox: list[int]            # [x, y, w, h]
    area: int                  # number of pixels
    score: float               # predicted IoU
    stability_score: float
    mean_rgb: list[float]      # [R, G, B] mean color in the masked region


class SegmentAllResponse(BaseModel):
    masks: list[MaskInfo]
    width: int
    height: int
    inference_time_ms: float


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@app.get("/health")
async def health():
    """Check if model is loaded and ready."""
    return {
        "status": "ok" if predictor is not None else "loading",
        "model": "sam2.1_hiera_tiny",
        "device": DEVICE,
        "has_auto_generator": mask_generator is not None,
    }


@app.post("/segment", response_model=SegmentResponse)
async def segment(req: SegmentRequest):
    """Run SAM 2 segmentation with point prompts."""
    if predictor is None:
        raise HTTPException(status_code=503, detail="Model not loaded yet")

    if len(req.point_coords) == 0:
        raise HTTPException(status_code=400, detail="point_coords cannot be empty")

    if len(req.point_coords) != len(req.point_labels):
        raise HTTPException(
            status_code=400,
            detail=f"point_coords ({len(req.point_coords)}) and point_labels ({len(req.point_labels)}) must have same length",
        )

    t0 = time.time()

    try:
        # Decode base64 PNG to numpy array
        image_bytes = base64.b64decode(req.image)
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        image_np = np.array(image)
        h, w = image_np.shape[:2]

        print(f"[SAM2] Segmenting {w}x{h} image with {len(req.point_coords)} points")

        # Prepare prompts as numpy arrays
        point_coords_np = np.array(req.point_coords, dtype=np.float32)
        point_labels_np = np.array(req.point_labels, dtype=np.int32)

        # Run inference (no CUDA autocast on CPU)
        with torch.inference_mode():
            predictor.set_image(image_np)
            masks, scores, _ = predictor.predict(
                point_coords=point_coords_np,
                point_labels=point_labels_np,
                multimask_output=req.multimask,
            )

        # Pick the mask with the highest score
        best_idx = int(np.argmax(scores))
        best_mask = masks[best_idx]  # shape: (H, W), dtype: bool
        best_score = float(scores[best_idx])

        # Flatten to 1D boolean list (row-major, same as our TypeScript expects)
        mask_flat = best_mask.flatten().tolist()

        elapsed_ms = (time.time() - t0) * 1000
        print(f"[SAM2] Done in {elapsed_ms:.0f}ms. Score: {best_score:.3f}, mask pixels: {sum(mask_flat)}/{len(mask_flat)}")

        return SegmentResponse(
            mask=mask_flat,
            width=w,
            height=h,
            score=best_score,
            inference_time_ms=elapsed_ms,
        )

    except Exception as e:
        elapsed_ms = (time.time() - t0) * 1000
        print(f"[SAM2] Error after {elapsed_ms:.0f}ms: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/segment-all", response_model=SegmentAllResponse)
async def segment_all(req: SegmentAllRequest):
    """Run automatic mask generation — segments everything in the image."""
    if mask_generator is None:
        raise HTTPException(status_code=503, detail="Auto mask generator not loaded")

    t0 = time.time()

    try:
        # Decode image
        image_bytes = base64.b64decode(req.image)
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        image_np = np.array(image)
        h, w = image_np.shape[:2]

        print(f"[SAM2-Auto] Segmenting {w}x{h} image (points_per_side={req.points_per_side})")

        # Update generator settings if different from defaults
        mask_generator.points_per_side = req.points_per_side
        mask_generator.min_mask_region_area = req.min_mask_region_area

        # Run automatic mask generation
        with torch.inference_mode():
            results = mask_generator.generate(image_np)

        print(f"[SAM2-Auto] Generated {len(results)} raw masks")

        # Sort by area descending and take top N
        results.sort(key=lambda x: x["area"], reverse=True)
        results = results[: req.max_masks]

        # Build response with mean RGB per mask
        masks_out = []
        for idx, r in enumerate(results):
            seg_mask = r["segmentation"]  # (H, W) bool numpy array
            mask_flat = seg_mask.flatten().tolist()

            # Compute mean RGB in the masked region
            masked_pixels = image_np[seg_mask]  # shape: (N, 3)
            if len(masked_pixels) > 0:
                mean_rgb = masked_pixels.mean(axis=0).tolist()
            else:
                mean_rgb = [0.0, 0.0, 0.0]

            bbox_raw = r["bbox"]  # [x, y, w, h] in XYWH format
            masks_out.append(
                MaskInfo(
                    id=idx,
                    mask=mask_flat,
                    bbox=[int(v) for v in bbox_raw],
                    area=int(r["area"]),
                    score=float(r["predicted_iou"]),
                    stability_score=float(r["stability_score"]),
                    mean_rgb=[round(v, 1) for v in mean_rgb],
                )
            )

        elapsed_ms = (time.time() - t0) * 1000
        total_px = w * h
        print(
            f"[SAM2-Auto] Done in {elapsed_ms:.0f}ms. "
            f"Returning {len(masks_out)} masks (top by area). "
            f"Image: {w}x{h} = {total_px} pixels"
        )

        return SegmentAllResponse(
            masks=masks_out,
            width=w,
            height=h,
            inference_time_ms=elapsed_ms,
        )

    except Exception as e:
        elapsed_ms = (time.time() - t0) * 1000
        print(f"[SAM2-Auto] Error after {elapsed_ms:.0f}ms: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    import uvicorn

    print(f"[SAM2] Starting server on port {PORT}...")
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="info")
