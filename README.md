# Local Background Remover

A background-removal web app that runs entirely on your own machine using a
real deep learning segmentation model (U²-Net, via the `rembg` library).

No cloud AI API, no API keys, no per-image cost, no data ever leaves your
computer. The only "download" involved is the model weights themselves,
fetched once from GitHub and cached locally.

## How it works

- **Model**: U²-Net (default) or U²-Netp (lighter/faster), served through
  `rembg`, which wraps the model in ONNX Runtime for fast CPU inference.
- **Backend**: FastAPI serves a single endpoint, `/api/remove-background`,
  that accepts an image and returns a PNG with the background made
  transparent.
- **Frontend**: a single static HTML page with drag-and-drop upload,
  before/after preview, and a download button.

## Setup

Requires Python 3.9–3.12.

```bash
cd bg-remover
python3 -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

## Run

```bash
uvicorn app:app --reload --port 8000
```

Then open **http://localhost:8000** in your browser.

The first time you process an image, `rembg` will download the U²-Net model
weights (~176 MB) to `~/.u2net/`. After that, everything runs fully offline.

### Using the lighter model

If you want faster processing (at some cost to quality), or a smaller
one-time download, run with the `u2netp` model instead:

```bash
MODEL_NAME=u2netp uvicorn app:app --reload --port 8000
```

## Notes on deploying this later

This app is built to run locally. If you later want to put it online:

- **Don't** try to run `rembg` (Python + ONNX Runtime + model weights) on
  Vercel serverless functions — the combined size tends to exceed Vercel's
  ~250MB function size limit, and cold starts / the 10s Hobby-plan timeout
  make it unreliable.
- A more Vercel-friendly path is a browser-side version using an ONNX model
  running via WebAssembly (e.g. the `@imgly/background-removal` npm
  package), so all processing happens on the visitor's device and Vercel
  just serves static files. That's a different (JS-based) implementation —
  happy to build that version too if you want to host this publicly later.
- Alternatively, host this exact Python app on a platform built for
  long-running Python processes (Render, Railway, Fly.io, a VPS, etc.)
  instead of Vercel's serverless model.
