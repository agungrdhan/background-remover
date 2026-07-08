"""
Local background-removal web app.

Runs entirely on your machine using rembg (a U^2-Net based deep image
segmentation model). No cloud AI API, no API keys, no per-request tokens.
The first run downloads the model weights once (from GitHub releases) and
caches them locally (~/.u2net); after that everything works fully offline.
"""

import io
import os

from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.responses import Response, HTMLResponse
from fastapi.staticfiles import StaticFiles
from rembg import remove, new_session

app = FastAPI(title="Local Background Remover")

# Model choice:
#   "u2net"   - default, best general-purpose quality (~176MB download, one-time)
#   "u2netp"  - lightweight/fast variant (~4MB), lower quality, good for quick tests
# Override via env var MODEL_NAME if you want to switch.
MODEL_NAME = os.environ.get("MODEL_NAME", "u2net")
# Force CPU inference: onnxruntime's CoreML provider hangs indefinitely
# compiling large models (e.g. birefnet-general, ~1GB) for the Neural Engine.
_session = new_session(MODEL_NAME, providers=["CPUExecutionProvider"])

STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", response_class=HTMLResponse)
def index():
    with open(os.path.join(STATIC_DIR, "index.html"), "r", encoding="utf-8") as f:
        return f.read()


@app.post("/api/remove-background")
async def remove_background(file: UploadFile = File(...)):
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Please upload an image file.")

    input_bytes = await file.read()
    if not input_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        output_bytes = remove(input_bytes, session=_session)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"Processing failed: {exc}") from exc

    return Response(content=output_bytes, media_type="image/png")


@app.get("/api/health")
def health():
    return {"status": "ok", "model": MODEL_NAME}
