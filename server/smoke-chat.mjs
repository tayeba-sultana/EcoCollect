import { chatMode, localModel } from "./local-chat.mjs";
import { retrieve } from "./semantic-guide.mjs";
import "dotenv/config";
import { answer, parseChat, prepare } from "./waste-guide.mjs";

const model = localModel({ mode: chatMode(process.env.CHAT_MODE), debug: true });
try {
  const catalog = ["Paper", "Plastic", "Glass", "Metal"].map((name) => ({
    name,
  }));
  console.log("Real local inference with an in-memory sample catalog");
  const history = [];
  for (const text of process.argv.length > 2
    ? process.argv.slice(2)
    : [
        "How do I recycle cardboard?",
        "How should I prepare it?",
        "How do I request a pickup?",
        "Can I recycle a plastic water bottle?",
        "glass jars",
        "metal cans",
        "waste reduction tips",
      ]) {
    history.push({ role: "user", text });
    const messages = parseChat({ messages: history.slice(-9) });
    const start = Date.now();
    if (model.mode === "semantic") {
      const result = await retrieve(messages, catalog, model);
      console.log({
        mode: model.mode, topic: result.topic, peakMiB: result.peakMiB,
        ms: Date.now() - start, retrieved: result.text,
      });
      history.push({ role: "model", text: result.text });
      continue;
    }
    const input = prepare(messages, catalog);
    const result = await model.infer(input.prompt);
    console.log({
      backend: model.backend,
      ms: Date.now() - start,
      peakMiB: result.peakMiB,
      generated: result.text,
    });
    const reply = answer(result, input);
    history.push({ role: "model", text: reply });
    console.log("Displayed tip:", reply.split("\n")[0]);
  }
} finally {
  model.close();
}
