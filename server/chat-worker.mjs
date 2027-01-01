import { registerHooks } from "node:module";
import { groundedTokens } from "./grounding.mjs";
import { resolve, sep } from "node:path";

// Transformers.js 3 imports both backends on Node, even for WASM. Resolve the
// native binding to its CPU WASM equivalent only in this isolated child.
const wasm = process.env.CHAT_BACKEND === "wasm";
if (wasm)
  registerHooks({
    resolve(name, context, next) {
      return next(
        name === "onnxruntime-node" ? "onnxruntime-web" : name,
        context,
      );
    },
  });
let generate;
async function load() {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowRemoteModels = false;
  env.localModelPath = resolve(import.meta.dirname, ".models") + sep;
  if (wasm) {
    env.backends.onnx.wasm.wasmPaths = undefined;
    env.backends.onnx.wasm.numThreads = 1;
  }
  return pipeline("text-generation", "smollm2", {
    device: "cpu",
    dtype: "q8",
    local_files_only: true,
    session_options: {
      executionProviders: [wasm ? "wasm" : "cpu"],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      enableCpuMemArena: false,
      enableMemPattern: false,
      ...(wasm && { extra: { session: { disable_prepacking: "1" } } }),
    },
  });
}
process.on("disconnect", () => process.exit());
process.on("message", async (messages) => {
  try {
    generate ??= await load();
    const { turns, facts, keywords } = messages;
    const [result] = await generate(turns, {
      max_new_tokens: 52,
      do_sample: false,
      logits_processor: [groundedTokens(generate.tokenizer, facts, keywords)],
      repetition_penalty: 1.04,
      return_full_text: false,
    });
    const text = result.generated_text.at(-1)?.content;
    process.send({
      text,
      peakMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
    });
  } catch (error) {
    console.error(
      "Local assistant runtime error",
      error?.code ?? error?.name ?? "ONNX",
    );
    if (process.env.CHAT_DEBUG === "1")
      console.error(String(error).slice(0, 350));
    process.send({ failed: true });
  }
});
