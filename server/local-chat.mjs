import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { check } from "./domain.mjs";

const worker = new URL("./chat-worker.mjs", import.meta.url);
const weights = new URL(
  "./.models/smollm2/onnx/model_quantized.onnx",
  import.meta.url,
);
export function localModel({
  backend = process.env.CHAT_BACKEND ||
    (process.platform === "win32" ? "wasm" : "cpu"),
  timeout = 45000,
  spawn = fork,
  ready = () => existsSync(weights),
  debug = false,
} = {}) {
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
      !limit || limit >= 768 * 1024 * 1024,
      503,
      "This server has too little memory to run the local assistant.",
    );
    check(
      ["cpu", "wasm"].includes(backend) && ready(),
      503,
      "The local model is unavailable. The server needs a configured runtime and downloaded weights.",
    );
    clearTimeout(idle);
    if (!child) {
      try {
        const current = spawn(worker, [], {
          execArgv: [],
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
      result?.text?.trim(),
      503,
      "Local AI inference failed. Please retry later.",
    );
    return result;
  }
  return { infer, close, backend };
}
export const model = localModel();
