import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { resolve, dirname } from "node:path";

const semantic = process.argv.includes("--semantic");
const repo = semantic
  ? "Xenova/all-MiniLM-L6-v2"
  : "HuggingFaceTB/SmolLM2-135M-Instruct";
const revision = semantic
  ? "751bff37182d3f1213fa05d7196b954e230abad9"
  : "12fd25f77366fa6b3b4b768ec3050bf629380bac";
const root = resolve(
  import.meta.dirname,
  ".models",
  semantic ? "minilm" : "smollm2",
);
const files = semantic
  ? {
      "config.json": 650,
      "tokenizer.json": 711661,
      "tokenizer_config.json": 366,
      "onnx/model_quantized.onnx": 22972370,
    }
  : {
      "config.json": 861,
      "generation_config.json": 132,
      "tokenizer.json": 2104556,
      "tokenizer_config.json": 3764,
      "onnx/model_quantized.onnx": 137147981,
    };
async function valid(path, size) {
  if ((await stat(path).catch(() => null))?.size !== size) return false;
  if (size < 10000000) return true;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return (
    hash.digest("hex") ===
    (semantic
      ? "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1"
      : "ecc1a19eece6494e2963cf74f78ace35916e8d0b803168ddd41db00979f18e39")
  );
}
for (const [name, size] of Object.entries(files)) {
  const target = resolve(root, name);
  if (await valid(target, size)) continue;
  await mkdir(dirname(target), { recursive: true });
  const temp = target + ".part";
  console.log("Downloading", name);
  try {
    const response = await fetch(
      "https://huggingface.co/" + repo + "/resolve/" + revision + "/" + name,
      { signal: AbortSignal.timeout(300000) },
    );
    if (!response.ok) throw Error("Model download HTTP " + response.status);
    await pipeline(response.body, createWriteStream(temp));
    if (!(await valid(temp, size))) throw Error("Invalid model file " + name);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}
console.log(repo, "q8 ready in", root);
