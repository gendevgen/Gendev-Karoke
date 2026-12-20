#!/usr/bin/env python3
"""
Gendev Smart Karaoke — Offline OCR Worker
Supports PaddleOCR PP-OCRv5 (Indonesian/Latin) as primary engine and RapidOCR ONNX fallback.
Outputs JSON array matching src-tauri/src/ocr.rs RawOcrEntry struct.
"""

import argparse
import glob
import json
import os
import sys


def run_paddle(frames, threads: int):
    from paddleocr import PaddleOCR  # type: ignore

    ocr = PaddleOCR(
        use_textline_orientation=True,
        lang="id",
        cpu_threads=threads,
        device="cpu",
    )
    results = []
    for path in frames:
        out = ocr.predict(path)
        for item in out or []:
            texts = item.get("rec_texts", []) if isinstance(item, dict) else []
            scores = item.get("rec_scores", []) if isinstance(item, dict) else []
            boxes = item.get("rec_polys", []) if isinstance(item, dict) else []
            for idx, txt in enumerate(texts):
                clean = str(txt).strip()
                if not clean:
                    continue
                conf = float(scores[idx]) * 100.0 if idx < len(scores) else 0.0
                bbox = {"x": 0.08, "y": 0.35, "w": 0.84, "h": 0.2}
                if idx < len(boxes) and len(boxes[idx]) >= 4:
                    xs = [p[0] for p in boxes[idx]]
                    ys = [p[1] for p in boxes[idx]]
                    bbox = {
                        "x": float(min(xs)),
                        "y": float(min(ys)),
                        "w": float(max(xs) - min(xs)),
                        "h": float(max(ys) - min(ys)),
                    }
                results.append(
                    {
                        "text": clean,
                        "frame_file": os.path.basename(path),
                        "confidence": round(conf, 1),
                        "bbox": bbox,
                    }
                )
    return results


def run_rapidocr(frames):
    from rapidocr_onnxruntime import RapidOCR  # type: ignore

    engine = RapidOCR()
    results = []
    for path in frames:
        lines, _ = engine(path)
        for row in lines or []:
            box, txt, score = row[0], row[1], row[2]
            clean = str(txt).strip()
            if not clean:
                continue
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            results.append(
                {
                    "text": clean,
                    "frame_file": os.path.basename(path),
                    "confidence": round(float(score) * 100.0, 1),
                    "bbox": {
                        "x": float(min(xs)),
                        "y": float(min(ys)),
                        "w": float(max(xs) - min(xs)),
                        "h": float(max(ys) - min(ys)),
                    },
                }
            )
    return results


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames-dir", required=True)
    parser.add_argument("--engine", choices=["paddleocr", "rapidocr"], default="paddleocr")
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()

    frames = sorted(glob.glob(os.path.join(args.frames_dir, "*.jpg")))
    if not frames:
        print("[]")
        return

    try:
        if args.engine == "rapidocr":
            entries = run_rapidocr(frames)
        else:
            try:
                entries = run_paddle(frames, max(1, min(4, args.threads)))
            except Exception as paddle_err:
                sys.stderr.write(f"PaddleOCR gagal, beralih ke RapidOCR ONNX: {paddle_err}\n")
                entries = run_rapidocr(frames)
        print(json.dumps(entries, ensure_ascii=False))
    except Exception as exc:
        sys.stderr.write(f"OCR worker error: {exc}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
