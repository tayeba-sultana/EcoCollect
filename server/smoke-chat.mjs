import { localModel } from "./local-chat.mjs";
import { answer, parseChat, prepare } from "./waste-guide.mjs";

const model = localModel({ debug: true });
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
    const input = prepare(parseChat({ messages: history.slice(-9) }), catalog);
    const start = Date.now();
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
