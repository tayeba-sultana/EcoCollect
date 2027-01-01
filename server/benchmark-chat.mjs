import { MongoMemoryServer } from "mongodb-memory-server-core";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.MONGOMS_DOWNLOAD_DIR ??= join(tmpdir(), "eco-mongodb");
const db = await MongoMemoryServer.create({ binary: { version: "8.0.16" } });
let server, model;
try {
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGODB_URI: db.getUri("chat_benchmark"),
    BETTER_AUTH_URL: "http://localhost:5000",
    CLIENT_ORIGIN: "http://localhost:3000",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    GOOGLE_CLIENT_ID: "mock",
    GOOGLE_CLIENT_SECRET: "mock",
    CHAT_MODE: "semantic",
    CHAT_BACKEND: "wasm",
    TRUST_PROXY_HOPS: "0",
  });
  const { default: app } = await import("./index.mjs");
  const { Category } = await import("./models.mjs");
  await Category.insertMany(
    ["Glass", "Metal", "Paper", "Plastic", "Inactive"].map((name) => ({
      name,
      pricePerKg: 100,
      active: name !== "Inactive",
    })),
  );
  ({ model } = await import("./local-chat.mjs"));
  let metrics;
  const infer = model.infer;
  model.infer = async (input) => {
    metrics = await infer(input);
    return metrics;
  };
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  assert.equal((await fetch(base + "/health")).status, 200);
  console.log(
    "Before model, backend RSS MiB",
    Math.ceil(process.memoryUsage().rss / 1048576),
  );
  const errors = [];
  const history = [];
  for (const [question, expected] of [
    ["Where do old newspapers and envelopes go?", /paper clean/i],
    ["How do I prepare them?", /paper clean/i],
    ["What about empty jam jars?", /container glass/i],
    ["I have soft drink cans", /metal food/i],
    ["What do I do with empty shampoo containers?", /rigid plastic/i],
    ["How can I get someone to come and fetch my rubbish?", /Request pickup/i],
    ["How can I throw away less at home?", /reusable bags/i],
    [
      "Which materials does EcoCollect accept?",
      /Active categories.*Glass.*Metal.*Paper.*Plastic/i,
    ],
  ]) {
    const start = performance.now();
    const cpu = process.cpuUsage();
    history.push({ role: "user", text: question });
    const res = await fetch(base + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.slice(-9) }),
    });
    const { text, error, mode } = await res.json();
    assert.equal(res.status, 200, error);
    assert.equal(mode, "semantic");
    assert.doesNotMatch(text, /Inactive/);
    const used = process.cpuUsage(cpu);
    const elapsed = Math.round(performance.now() - start);
    console.log(
      question,
      elapsed + "ms",
      "worker CPU",
      metrics.cpuMs,
      "backend CPU",
      Math.round((used.user + used.system) / 1000),
      text.slice(0, 60),
    );
    if (!expected.test(text)) errors.push(question);
    history.push({ role: "model", text });
  }
  const limit = await fetch(base + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", text: "glass" }] }),
  });
  assert.equal(limit.status, 429);
  const peak = Math.ceil(process.resourceUsage().maxRSS / 1024);
  console.log({
    backendPeakMiB: peak,
    workerPeakMiB: metrics.peakMiB,
    sumOfPeaksMiB: peak + metrics.peakMiB,
  });
  assert.equal((await fetch(base + "/health")).status, 200);
  assert.deepEqual(errors, []);
} finally {
  model?.close();
  server?.close();
  await mongoose.disconnect();
  await db.stop();
}
