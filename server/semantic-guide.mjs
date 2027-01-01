import { readFile } from "node:fs/promises";
import { check } from "./domain.mjs";
import { guide, general, booking, explanation } from "./waste-guide.mjs";

// Multiple descriptions per subject keep short item queries and broad
// questions comparable without running the encoder on the catalog at runtime.
const queries = {
  plastic: [
    "plastic containers, shampoo and detergent packaging, PET water bottles and milk jugs",
    "disposable plastic water bottle",
    "How do I recycle plastic bags, film, wrappers and yogurt tubs?",
  ],
  paper: [
    "paper, books, envelopes, junk mail, old magazines and newspapers",
    "flatten corrugated cardboard cartons, delivery boxes, pizza boxes and paper packaging",
  ],
  glass: [
    "glass bottles, jam jars and clear glass containers",
    "broken glass, mirrors, porcelain, window panes and ceramics",
  ],
  metal: [
    "aluminium soda cans, steel food tins, empty beverage cans",
    "aluminum foil, scrap metal and tin recycling",
  ],
  organic: [
    "compost vegetable peelings, leftover food, banana skins and garden scraps",
  ],
  electronics: [
    "used batteries, old mobile phones, laptops, chargers and electronic waste",
    "hazardous waste, paint, chemicals and light bulbs",
  ],
  "waste reduction": [
    "How can I cut down on rubbish and prevent waste at home?",
    "reduce household trash, reuse items, repair, donate and avoid disposable packaging",
  ],
  booking: [
    "How do I arrange a collection or request a pickup?",
    "schedule a driver to come to my home and pick up waste",
    "doorstep rubbish removal service, send someone to collect trash from my house",
    "choose a service area, address, preferred date, time slot and estimated weight",
  ],
  catalog: [
    "Which categories and materials does EcoCollect accept?",
    "What kinds of waste are available for collection here?",
  ],
  general: [
    "Why is recycling important? How does it work?",
    "How to sort mixed waste, prepare recyclables and separate rubbish",
  ],
};
export const documents = Object.entries(queries).flatMap(([topic, rows]) =>
  [
    ...rows,
    explanation[topic] && "How can I recycle " + topic + "?",
    explanation[topic],
    guide.find(([name]) => name === topic)?.[2] ??
      (topic === "booking" ? booking : topic === "general" ? general : ""),
  ]
    .filter(Boolean)
    .map((text) => ({ topic, text })),
);
export const indexPath = new URL(
  "./.models/minilm/index.json",
  import.meta.url,
);
const words = (text) => text.toLowerCase().match(/[a-z]+/g) ?? [];
const vocabulary = new Set(
  words(
    documents.map((d) => d.text).join(" ") +
      " " +
      Object.values(explanation).join(" ") +
      " clean dirty greasy wet dry torn damaged empty wash rinse toss put throw away bin dispose unwanted old sheets parcels shipping parcel package can jar bottle box wrapper carton newspaper magazine battery phone plastic paper glass metal bag tin fruit vegetables bread peels wire appliance computer waste disposal category accepted suitable goes where which this these that them it those next then should could would please help tips advice less reduce minimize sustainable environment eco friendly sort sorting recyclable reuse book request collect items pickup collection appointment doorstep service send someone fetch junk refuse garbage debris kitchen leftovers drink drinks soft sparkling fizzy cola soup canned coffee bottle caps jam jamjar sauce pasta pickles pickle preserve courier moving printed reading catalogues cardboard fruit juice cans soda drink containers container pot pots textile clothing clothes fabrics shoes garden cuttings landfill single use alternatives composting responsible save landfill reduction",
  ),
);
function sanitize(text) {
  return words(text)
    .filter((w) => vocabulary.has(w))
    .slice(0, 32)
    .join(" ");
}
export function semanticQuery(messages) {
  const turns = messages
    .filter((m) => m.role === "user")
    .map((m) => sanitize(m.text));
  const question = turns.pop();
  const followup = /\b(it|them|these|those|then|next|that)\b/.test(question);
  const previous = turns
    .reverse()
    .find((q) => q && !/\b(it|them|these|those|then|next|that)\b/.test(q));
  return (followup && previous ? previous + " " + question : question).slice(
    0,
    320,
  );
}
let cached;
async function index() {
  if (cached) return cached;
  try {
    const rows = JSON.parse(await readFile(indexPath, "utf8"));
    if (
      rows.length !== documents.length ||
      rows.some(
        (r, i) =>
          r.text !== documents[i].text ||
          r.vector.length !== 384 ||
          !r.vector.every(Number.isFinite),
      )
    )
      throw Error();
    cached = rows;
    return rows;
  } catch {
    check(
      false,
      503,
      "Semantic search is unavailable. The server needs a current knowledge index.",
    );
  }
}
export async function retrieve(messages, categories, model) {
  const query = semanticQuery(messages);
  const raw = messages.at(-1).text.toLowerCase();
  const matches = categories.filter((c) =>
    [c.name, ...(c.examples ?? [])].some(
      (term) => term.length > 2 && raw.includes(term.toLowerCase()),
    ),
  );
  const hint = matches
    .map((c) => sanitize(c.name))
    .filter((name) => name && !query.includes(name))
    .slice(0, 2)
    .join(" ");
  check(
    query || matches.length,
    400,
    "Please describe a material or ask about recycling or collection.",
  );
  const rows = await index();
  const result = await model.infer(
    ([query, hint].filter(Boolean).join(" ") || "waste categories").slice(
      0,
      320,
    ),
  );
  const scores = rows
    .map((row, i) => ({
      topic: documents[i].topic,
      score: result.vector.reduce((sum, v, j) => sum + v * row.vector[j], 0),
    }))
    .sort((a, b) => b.score - a.score);
  const best = scores[0];
  const topic = best.score >= 0.26 ? best.topic : "general";
  const section = guide.find(([name]) => name === topic);
  const text = [];
  if (topic === "booking") text.push(booking);
  else if (section) text.push(section[2], explanation[topic]);
  else if (topic === "general")
    text.push(
      "Recycling recovers materials for new products and reduces landfill waste.",
      general,
    );
  if (
    topic === "catalog" ||
    topic === "booking" ||
    topic === "general" ||
    (section && topic !== "waste reduction")
  ) {
    const relevant = matches.length
      ? matches
      : categories.filter(
          (c) => section && section[1].test(c.name.toLowerCase()),
        );
    const list = relevant.length ? relevant : categories;
    text.push(
      !list.length
        ? "No active categories are listed."
        : (relevant.length
            ? "Possible active categories"
            : "Active categories") +
            " · " +
            list
              .map(
                (c) =>
                  c.name +
                  (c.examples?.length
                    ? " (" + c.examples.slice(0, 3).join(", ") + ")"
                    : ""),
              )
              .join("; ")
              .slice(0, 550) +
            ". Check Waste categories for specific item restrictions.",
    );
  }
  return {
    text: text.filter(Boolean).join("\n\n").slice(0, 1600),
    topic,
    peakMiB: result.peakMiB,
    cpuMs: result.cpuMs,
  };
}
