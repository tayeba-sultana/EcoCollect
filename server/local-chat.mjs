import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { check } from "./domain.mjs";

const MiB = 1024 * 1024;
const generativeMinimum = 768 * MiB;
const semanticMinimum = 448 * MiB;

export function chatMode(configured, limit = process.constrainedMemory()) {
  return configured || (limit && limit < generativeMinimum ? "semantic" : "generative");
}

export function localModel({
  mode = "generative",
  backend = process.env.CHAT_BACKEND ||
    (mode === "semantic" || process.platform === "win32" ? "wasm" : "cpu"),
  timeout = 45000,
  spawn = fork,
  ready = () =>
    existsSync(
      new URL(
        "./.models/" +
          (mode === "semantic" ? "minilm" : "smollm2") +
          "/onnx/model_quantized.onnx",
        import.meta.url,
      ),
    ),
  debug = false,
} = {}) {
  const worker = new URL(
    mode === "semantic" ? "./semantic-worker.mjs" : "./chat-worker.mjs",
    import.meta.url,
  );
  let child, pending, idle;
  function close() {
    clearTimeout(idle);
    const old = child;
    child = undefined;
    old?.kill();
    pending?.(null);
  }
  async function infer(messages) {
    check(!pending, 429, "The assistant is busy. Please retry shortly.");
    const limit = process.constrainedMemory();
    check(
      !limit || limit >= (mode === "semantic" ? semanticMinimum : generativeMinimum),
      503,
      "This server has too little memory to run the local assistant.",
    );
    check(
      ["generative", "semantic"].includes(mode) &&
        ["cpu", "wasm"].includes(backend) &&
        ready(),
      503,
      "The local model is unavailable. The server needs a configured runtime and downloaded weights.",
    );
    clearTimeout(idle);
    if (!child) {
      if (mode === "semantic" && limit) {
        check(
          limit - process.memoryUsage.rss() >= 288 * MiB,
          503,
          "The server is short on memory. Please retry later.",
        );
      }
      try {
        const current = spawn(worker, [], {
          execArgv:
            mode === "semantic"
              ? [
                  "--max-old-space-size=48",
                  "--max-semi-space-size=2",
                  "--expose-gc",
                ]
              : [],
          windowsHide: true,
          env: {
            SystemRoot: process.env.SystemRoot,
            PATH: process.env.PATH,
            CHAT_BACKEND: backend,
            CHAT_DEBUG: debug ? "1" : "0",
          },
        });
        child = current;
        const stopped = () => {
          if (child === current) close();
        };
        current.once("error", stopped);
        current.once("exit", stopped);
        current.on("message", (result) => {
          if (child !== current) return;
          if (result.failed) return close();
          pending?.(result);
          idle = setTimeout(close, 180000);
          idle.unref();
        });
      } catch {
        check(false, 503, "The model process could not start.");
      }
    }
    let expired = false;
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        expired = true;
        close();
      }, timeout);
      pending = (value) => {
        clearTimeout(timer);
        pending = undefined;
        resolve(value);
      };
      const current = child;
      try {
        current.send(messages, (err) => {
          if (err && current === child) close();
        });
      } catch {
        close();
      }
    });
    check(!expired, 504, "The local model timed out. Please retry.");
    check(
      mode === "semantic"
        ? result?.vector?.length === 384 && result.vector.every(Number.isFinite)
        : result?.text?.trim(),
      503,
      "Local AI inference failed. Please retry later.",
    );
    return result;
  }
  return { infer, close, backend, mode };
}
export const model = localModel({
  mode: chatMode(process.env.CHAT_MODE),
});
