"""Train the on-device classifier and export it for the extension.

Usage:
    pip install -r tools/requirements.txt
    python tools/train.py --labels data/labels.jsonl --test data/test.jsonl

Writes models/ragebait/ (config, tokenizer, onnx/model_quantized.onnx).
The extension uses it automatically on next reload instead of the zero-shot model.
--test is your hand-labeled set (same JSONL shape); titles in it are removed
from training so the score is honest.
"""
import argparse
import json
import pathlib
import random
import shutil
import tempfile

import numpy as np
from datasets import Dataset
from transformers import (AutoModelForSequenceClassification, AutoTokenizer, DataCollatorWithPadding, Trainer,
                          TrainingArguments)

ROOT = pathlib.Path(__file__).resolve().parent.parent
LABELS = ["positive", "neutral", "major_news", "outrage", "drama", "gossip"]
BASE = "microsoft/MiniLM-L12-H384-uncased"  # ~33M params; small and fast in the browser


def read(path: str) -> list[dict]:
    rows = []
    for line in pathlib.Path(path).read_text(encoding="utf-8").splitlines():
        try:
            o = json.loads(line)
        except json.JSONDecodeError:
            continue
        if o.get("category") in LABELS and o.get("title"):
            rows.append({"text": o["title"], "label": LABELS.index(o["category"])})
    return rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--labels", default="data/labels.jsonl")
    ap.add_argument("--test", default=None)
    ap.add_argument("--epochs", type=float, default=4)
    ap.add_argument("--out", default=str(ROOT / "models" / "ragebait"))
    args = ap.parse_args()

    rows = read(args.labels)
    test = read(args.test) if args.test else []
    test_titles = {r["text"] for r in test}
    rows = [r for r in rows if r["text"] not in test_titles]
    random.seed(0)
    random.shuffle(rows)
    if not test:
        cut = max(200, len(rows) // 10)
        test, rows = rows[:cut], rows[cut:]
    counts = {l: sum(r["label"] == i for r in rows) for i, l in enumerate(LABELS)}
    print(f"train {len(rows)}  test {len(test)}  per class {counts}")

    tok = AutoTokenizer.from_pretrained(BASE)
    model = AutoModelForSequenceClassification.from_pretrained(
        BASE, num_labels=len(LABELS), id2label=dict(enumerate(LABELS)), label2id={l: i for i, l in enumerate(LABELS)})

    def enc(b):
        return tok(b["text"], truncation=True, max_length=64)

    train_ds = Dataset.from_list(rows).map(enc, batched=True)
    test_ds = Dataset.from_list(test).map(enc, batched=True)

    # Weight classes so rare categories are not ignored.
    freq = np.array([max(counts[l], 1) for l in LABELS], dtype=np.float32)
    weights = (freq.sum() / (len(LABELS) * freq))

    import torch

    class WeightedTrainer(Trainer):
        def compute_loss(self, model, inputs, return_outputs=False, **kw):
            labels = inputs.pop("labels")
            outputs = model(**inputs)
            loss = torch.nn.functional.cross_entropy(
                outputs.logits, labels, weight=torch.tensor(weights, device=outputs.logits.device))
            return (loss, outputs) if return_outputs else loss

    def metrics(p):
        pred = p.predictions.argmax(-1)
        return {"accuracy": float((pred == p.label_ids).mean())}

    work = pathlib.Path(tempfile.mkdtemp())
    trainer = WeightedTrainer(
        model=model,
        args=TrainingArguments(output_dir=str(work / "ckpt"), num_train_epochs=args.epochs, learning_rate=5e-5,
                               per_device_train_batch_size=32, per_device_eval_batch_size=64, eval_strategy="epoch",
                               save_strategy="no", logging_steps=50, report_to=[]),
        train_dataset=train_ds, eval_dataset=test_ds, data_collator=DataCollatorWithPadding(tok),
        compute_metrics=metrics)
    trainer.train()
    print("test:", trainer.evaluate())

    hf_dir = work / "hf"
    trainer.save_model(str(hf_dir))
    tok.save_pretrained(str(hf_dir))

    # Export to ONNX and quantize to int8 for the browser.
    from optimum.onnxruntime import ORTModelForSequenceClassification
    from onnxruntime.quantization import QuantType, quantize_dynamic

    onnx_dir = work / "onnx"
    ORTModelForSequenceClassification.from_pretrained(str(hf_dir), export=True).save_pretrained(str(onnx_dir))

    out = pathlib.Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    (out / "onnx").mkdir(parents=True)
    quantize_dynamic(str(onnx_dir / "model.onnx"), str(out / "onnx" / "model_quantized.onnx"), weight_type=QuantType.QInt8)
    for name in ("config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "vocab.txt"):
        src = hf_dir / name
        if src.exists():
            shutil.copy(src, out / name)
    size = (out / "onnx" / "model_quantized.onnx").stat().st_size / 1e6
    print(f"Wrote {out} ({size:.1f} MB model). Reload the extension to use it.")


if __name__ == "__main__":
    main()
