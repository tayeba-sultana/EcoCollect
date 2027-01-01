import * as ort from "onnxruntime-web";
import { readFile } from "node:fs/promises";

ort.env.wasm.numThreads = 1;
const root = new URL("./.models/minilm/", import.meta.url);
let session, vocab;
async function load() {
  vocab = JSON.parse(await readFile(new URL("tokenizer.json", root), "utf8"))
    .model.vocab;
  session = await ort.InferenceSession.create(
    await readFile(new URL("onnx/model_quantized.onnx", root)),
    {
      executionProviders: ["wasm"],
      enableCpuMemArena: false,
      enableMemPattern: false,
      extra: { session: { disable_prepacking: "1" } },
    },
  );
}

// The sanitized English queries and the index use the same uncased BERT
// WordPiece vocabulary. Bound both sequence length and attention allocations.
function tokenize(text) {
  const ids = [vocab["[CLS]"]];
  for (const word of text.toLowerCase().match(/[a-z0-9]+|[^a-z0-9\s]/g) ?? []) {
    const parts = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      let id;
      while (end > start) {
        id = vocab[(start ? "##" : "") + word.slice(start, end)];
        if (Number.isInteger(id)) break;
        end--;
      }
      if (start === end) {
        parts.splice(0, parts.length, vocab["[UNK]"]);
        break;
      }
      parts.push(id);
      start = end;
    }
    if (ids.length + parts.length > 63) break;
    ids.push(...parts);
  }
  return [...ids, vocab["[SEP]"]];
}

export async function embed(text) {
  if (!session) {
    await load();
    // Release transient ONNX and WASM file buffers before allocating attention tensors.
    globalThis.gc?.();
  }
  const ids = tokenize(text);
  const tensor = (values) =>
    new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [
      1,
      ids.length,
    ]);
  const { last_hidden_state: hidden } = await session.run({
    input_ids: tensor(ids),
    attention_mask: tensor(ids.map(() => 1)),
    token_type_ids: tensor(ids.map(() => 0)),
  });
  if (hidden.dims[2] !== 384) throw Error("Unexpected MiniLM output");
  // Single sequence, no padding. L2 normalization cancels the mean divisor.
  const pooled = Array(384).fill(0);
  for (let i = 0; i < hidden.data.length; i++)
    pooled[i % 384] += hidden.data[i];
  const norm = Math.hypot(...pooled);
  if (!norm || !Number.isFinite(norm)) throw Error("Invalid embedding");
  return pooled.map((value) => value / norm);
}
if (process.send) {
  process.on("disconnect", () => process.exit());
  process.on("message", async (text) => {
    try {
      const start = session ? process.cpuUsage() : undefined;
      const vector = await embed(text);
      const cpu = process.cpuUsage(start);
      process.send({
        vector,
        peakMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
        cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      });
    } catch {
      process.send({ failed: true });
    }
  });
}
