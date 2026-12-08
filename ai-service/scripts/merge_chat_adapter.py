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
    # Load on CPU without a device map so PEFT cannot redispatch or offload layers.
    base = AutoModelForCausalLM.from_pretrained(
        config.base_model_name_or_path, torch_dtype=torch.float16, low_cpu_mem_usage=True,
    )
    model = PeftModel.from_pretrained(base, args.adapter, torch_device="cpu")
    model.merge_and_unload(safe_merge=True).save_pretrained(args.output)
    AutoTokenizer.from_pretrained(args.adapter).save_pretrained(args.output)


if __name__ == "__main__":
    main()
