"""Fine-tune a Qwen2.5 instruction adapter on a CUDA GPU."""
import argparse
import json
from pathlib import Path


def encode_data(path, tokenizer, max_length):
    encoded = []
    with path.open(encoding="utf-8-sig") as source:
        for line in source:
            messages = json.loads(line)["messages"]
            if [row["role"] for row in messages] != ["system", "user", "assistant"]:
                raise ValueError(f"Expected system, user and assistant messages in {path}")
            prompt = tokenizer.apply_chat_template(messages[:-1], tokenize=True, add_generation_prompt=True)
            completion = tokenizer.encode(messages[-1]["content"], add_special_tokens=False)
            completion.append(tokenizer.eos_token_id)
            input_ids = prompt + completion
            if len(input_ids) <= max_length:
                encoded.append({"input_ids": input_ids, "attention_mask": [1] * len(input_ids),
                                "labels": [-100] * len(prompt) + completion})
    print(f"{path}: {len(encoded)} usable examples at {max_length} tokens", flush=True)
    if not encoded:
        raise ValueError(f"No examples fit in {path}")
    return encoded


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--base", default="Qwen/Qwen2.5-1.5B-Instruct")
    parser.add_argument("--max-length", type=int, default=768)
    parser.add_argument("--epochs", type=float, default=2)
    parser.add_argument("--max-steps", type=int, default=-1)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()

    import torch
    from transformers import AutoTokenizer

    if not args.prepare_only and not torch.cuda.is_available():
        parser.error("CUDA is required. Use a CUDA PyTorch installation or a remote GPU notebook.")
    tokenizer = AutoTokenizer.from_pretrained(args.base)
    tokenizer.padding_side = "right"
    train = encode_data(args.data / "train.jsonl", tokenizer, args.max_length)
    validation = encode_data(args.data / "validation.jsonl", tokenizer, args.max_length)
    if args.prepare_only:
        return

    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import (AutoModelForCausalLM, BitsAndBytesConfig, DataCollatorForSeq2Seq,
                              Trainer, TrainingArguments)

    bf16 = torch.cuda.is_bf16_supported()
    dtype = torch.bfloat16 if bf16 else torch.float16
    model = AutoModelForCausalLM.from_pretrained(
        args.base, torch_dtype=dtype, device_map={"": 0}, quantization_config=BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=dtype,
        ),
    )
    model.config.use_cache = False
    checkpointing = {"use_reentrant": False}
    model = prepare_model_for_kbit_training(model, gradient_checkpointing_kwargs=checkpointing)
    model = get_peft_model(model, LoraConfig(
        r=8, lora_alpha=16, lora_dropout=0.05, bias="none",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"], task_type="CAUSAL_LM",
    ))
    model.print_trainable_parameters()
    trainer = Trainer(
        model=model, train_dataset=train, eval_dataset=validation, processing_class=tokenizer,
        data_collator=DataCollatorForSeq2Seq(tokenizer, label_pad_token_id=-100),
        args=TrainingArguments(
            output_dir=str(args.output), num_train_epochs=args.epochs, max_steps=args.max_steps,
            per_device_train_batch_size=1, per_device_eval_batch_size=1, gradient_accumulation_steps=8,
            learning_rate=1e-4, bf16=bf16, fp16=not bf16, gradient_checkpointing=True,
            gradient_checkpointing_kwargs=checkpointing, optim="paged_adamw_8bit",
            eval_strategy="no" if args.max_steps > 0 else "epoch",
            save_strategy="no" if args.max_steps > 0 else "epoch",
            prediction_loss_only=True, save_total_limit=2, load_best_model_at_end=args.max_steps < 0,
            logging_steps=5, report_to="none", seed=42,
        ),
    )
    trainer.train()
    trainer.save_model(str(args.output))
    if args.max_steps < 0:
        trainer.save_metrics("eval", trainer.evaluate())


if __name__ == "__main__":
    main()
