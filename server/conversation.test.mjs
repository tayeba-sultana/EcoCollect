import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { casualReply } from "./conversation.mjs";
import { inScope, retrieve, semanticQuery } from "./semantic-guide.mjs";
import { localModel } from "./local-chat.mjs";

const user = text => ({ role: "user", text });
const categories = ["Paper", "Glass", "Metal", "Plastic"].map(name => ({ name }));

test("standalone greetings and everyday turns need no model", () => {
  for (const text of ["Hi!", "HELLO", "Hey there", "good morning", "Good afternoon.", "Good evening 👋"])
    assert.match(casualReply(text), /Hello/);
  for (const text of ["thanks", "Thank you!", "Thanks a lot", "thank you so much"])
    assert.match(casualReply(text), /welcome/);
  for (const text of ["Bye!", "goodbye", "See you later", "Thanks, bye"])
    assert.match(casualReply(text), /Goodbye/);
  assert.match(casualReply("Hi, how are you?"), /ready to help/);
});

test("unrelated questions are redirected and mixed questions keep their subject", () => {
  for (const text of ["Tell me a joke", "What is the weather today?", "Who won the world cup?",
    "What is the capital of France?", "Write a Python program", "What is 2+2?"])
    assert.equal(inScope([user(text)], categories), false, text);
  for (const text of ["Hello, can I recycle glass?", "Thanks! What about cardboard?", "How do I reduce waste?"]) {
    assert.equal(casualReply(text), undefined);
    assert.equal(inScope([user(text)], categories), true);
  }
  assert.ok(inScope([user("Velvet")], [{ name: "Textiles", examples: ["Velvet"] }]));
  const turns = [user("paper"), user("Thank you"), user("What is the weather?"), user("How do I prepare it?")];
  assert.match(semanticQuery(turns), /^paper /);
});

// Keep the ordinary suite offline. A prepared server also exercises real inference.
test("MiniLM covers all eight assignment capabilities with active category grounding", {
  skip: !existsSync(new URL("./.models/minilm/onnx/model_quantized.onnx", import.meta.url)),
}, async t => {
  const model = localModel({ mode: "semantic", backend: "wasm" });
  t.after(() => model.close());
  for (const [question, expected] of [
    ["Explain different waste categories", /group items by material/],
    ["I have soft drink cans", /Possible active categories · Metal/],
    ["How is plastic recycled?", /pellets/],
    ["How is paper recycled?", /fibers/],
    ["How is glass recycled?", /cullet/],
    ["How is metal recycled?", /melted/],
    ["Which materials does EcoCollect accept?", /Active categories · Paper; Glass; Metal; Plastic/],
    ["How do I request a pickup?", /Dashboard.*Request pickup/],
    ["What happens after I submit a request?", /administrator reviews/],
    ["How can I throw away less at home?", /reusable bags/],
    ["How does recycling help the planet?", /save energy/],
    ["Why should I rinse containers?", /residue/],
    ["Hello, can I recycle cardboard?", /Flatten cardboard/],
    ["Can I recycle pizza boxes?", /greasy/],
    ["How do I recycle batteries?", /specialist/],
    ["Give me some recycling tips", /Sort materials/],
    ["How do I recycle a water bottle?", /plastic bottles/],
    ["What is e-waste?", /electronics/],
    ["Can I recycle old clothes?", /textile recycler/],
    ["What is upcycling?", /new purpose/],
    ["How do I start composting?", /dry leaves/],
  ]) {
    const turns = [user(question)];
    assert.ok(inScope(turns, categories), question);
    const { text } = await retrieve(turns, categories, model);
    assert.match(text, expected, question + " → " + text);
  }
});
