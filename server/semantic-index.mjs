import { writeFile } from "node:fs/promises";
import { documents, indexPath } from "./semantic-guide.mjs";
import { embed } from "./semantic-worker.mjs";
const rows = [];
for (const { text } of documents)
  rows.push({ text, vector: await embed(text) });
await writeFile(indexPath, JSON.stringify(rows));
console.log("Indexed", rows.length, "passages with MiniLM.");
