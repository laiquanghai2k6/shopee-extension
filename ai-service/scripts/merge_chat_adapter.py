"""Merge a trained PEFT adapter into a model directory for GGUF conversion."""
import argparse
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    import torch
    from peft import PeftConfig, PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    config = PeftConfig.from_pretrained(args.adapter)
    base = AutoModelForCausalLM.from_pretrained(
        config.base_model_name_or_path, device_map={"": "cpu"}, torch_dtype=torch.float32,
    )
    model = PeftModel.from_pretrained(base, args.adapter).merge_and_unload(safe_merge=True)
    model.to(dtype=torch.float16).save_pretrained(args.output)
    AutoTokenizer.from_pretrained(args.adapter).save_pretrained(args.output)


if __name__ == "__main__":
    main()
