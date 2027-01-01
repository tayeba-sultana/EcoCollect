import { readFile } from "node:fs/promises";
import { check } from "./domain.mjs";
import { guide, general, booking, explanation } from "./waste-guide.mjs";
import { casualReply } from "./conversation.mjs";

const guidance = {
  textiles: "Repair or donate wearable clothes. For worn-out fabric, check whether a local textile recycler takes it. Keep textiles clean and dry and check the active categories before requesting pickup.",
  reuse: "Reuse means using something again. Upcycling gives it a new purpose, such as turning an old shirt into a shopping bag. Try repairing or donating items before recycling them.",
  compost: "Biodegradable materials can break down through the action of microorganisms. Some need special conditions. For home composting, mix fruit and vegetable scraps with dry leaves, keep the pile slightly damp and turn it regularly. Check local rules for compostable packaging.",
  collection: "After you submit a request, an administrator reviews it. If approved, an operator is assigned and confirms the pickup date and time. Keep each material separate. At pickup the operator collects and weighs each category. You can follow progress in your dashboard.",
  sorting: "Waste categories group items by material. Paper includes newspapers and cardboard, glass includes jars, metal includes cans, and plastic includes many bottles. Food scraps are organic waste. Electronics need separate handling. Check the active list before booking.",
  contamination: "Food, liquids and unsuitable items can spoil clean recyclables. Empty containers, rinse off residue and keep paper dry. Separate food-soiled paper and check local rules before adding it to a recycling bin.",
  impact: "Recycling replaces some new raw materials with recovered ones. This can save energy, reduce mining and logging, and keep waste out of landfills. Reusing an item first can avoid manufacturing a replacement.",
  processing: "Recyclables are sorted by material, cleaned and processed into raw materials for new products. " + ["plastic", "paper", "glass", "metal"].map(name => explanation[name]).join(" "),
};

// Multiple descriptions per subject keep short item queries and broad
// questions comparable without running the encoder on the catalog at runtime.
const queries = {
  plastic: [
    "How do I recycle a plastic water bottle?",
    "plastic containers, shampoo and detergent packaging, PET water bottles and milk jugs",
    "disposable plastic water bottle",
    "How do I recycle plastic bags, film, wrappers and yogurt tubs?",
  ],
  paper: [
    "Can I recycle pizza boxes? What about greasy cardboard?",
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
    "What is e-waste? How do I recycle electronics?",
    "How do I recycle batteries? Where can I dispose of a battery?",
    "used batteries, old mobile phones, laptops, chargers and electronic waste",
    "hazardous waste, paint, chemicals and light bulbs",
  ],
  "waste reduction": [
    "How to reduce waste? Give me waste reduction tips.",
    "How can I throw away less at home?",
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
    "What waste can I recycle? Which waste types are accepted by EcoCollect?",
    "Which categories and materials does EcoCollect accept?",
    "What kinds of waste are available for collection here?",
  ],
  general: [
    "Give me some recycling tips. How should I sort recyclables?",
    "Why is recycling important? How does it work?",
    "How to sort mixed waste, prepare recyclables and separate rubbish",
  ],
  collection: [
    "How does the EcoCollect collection process work? What happens after I submit a pickup request?",
    "Who reviews and approves requests, schedules the operator and weighs items at pickup?",
  ],
  sorting: [
    "Explain the different types of waste and how to classify each material into categories.",
    "How do I separate waste at home?",
  ],
  contamination: [
    "What is contamination? Why must recyclables be clean and dry?",
    "Can dirty packaging, leftover food or liquids spoil a recycling bin?",
  ],
  impact: [
    "Why should we recycle? How can we keep waste out of landfills?",
    "What are the environmental benefits of recycling? Does it save energy and conserve natural resources?",
    "How does recycling help the planet, reduce pollution and protect the environment?",
  ],
  processing: [
    "What happens to recyclables at a recycling facility? How are materials turned into new products?",
    "How are plastic paper glass and metal recycled?",
  ],
  textiles: ["Can I recycle old clothes, textiles, fabrics and shoes?"],
  reuse: ["How can I reuse things? What is upcycling?"],
  compost: ["What is biodegradable or compostable waste?", "How do I start composting at home?"],
};
export const documents = Object.entries(queries).flatMap(([topic, rows]) =>
  [
    ...rows,
    explanation[topic] && "How can I recycle " + topic + "?",
    explanation[topic] && "How is " + topic + " recycled?",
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
// Include the existing guide's item aliases even when absent from its prose.
for (const word of words("plastics hdpe polythene polyethylene receipts windows wine vegetables leaves computers repairing donating eco pickups biodegradable compostable upcycling bins sorting"))
  vocabulary.add(word);
function sanitize(text) {
  return words(text.replace(/\be[- ]?waste\b/gi, "electronics"))
    .filter((w) => vocabulary.has(w))
    .slice(0, 32)
    .join(" ");
}
export function semanticQuery(messages) {
  const turns = messages
    .filter((m) => m.role === "user" && !casualReply(m.text))
    .map((m) => sanitize(m.text));
  const question = turns.pop() ?? "";
  const followup = /\b(it|them|these|those|then|next|that)\b/.test(question);
  const previous = turns
    .reverse()
    .find((q) => hasSubject(q) && !/\b(it|them|these|those|then|next|that)\b/.test(q));
  return (followup && previous ? previous + " " + question : question).slice(
    0,
    320,
  );
}
// A grammatical fragment left after sanitization ("what is the") is not a topic.
// These words still reach MiniLM when they accompany a subject.
const filler = new Set(words(`
  a an the i me my you your we us our they their he she his her it its these those
  them that this there here then next is am are was were be been being do does did
  will would could should can may must have has had how why what which who where when
  about for of on in at to from into through by with and or as if so some any more
  tell explain please help give show make get come go send someone use work works
  today new old first before after home house time good day take need want like know
  important tips advice suitable available save check choose much many one each
  other different types kinds program turn local takes form clear products parts
  out used ask off down up open sign enter confirm happens reviews natural protect
  turned shape compatible mail rules less keep water light area date preferred drop
  benefits customer service address drink food book friendly world things start
`));
const hasSubject = query => words(query).some(word => !filler.has(word));
function categoryMatches(raw, categories) {
  return categories.filter(c => [c.name, ...(c.examples ?? [])].some(
    term => term.length > 2 && raw.includes(term.toLowerCase()),
  ));
}
export function inScope(messages, categories) {
  const raw = messages.at(-1).text.toLowerCase();
  return categoryMatches(raw, categories).length > 0 ||
    hasSubject(semanticQuery(messages)) ||
    guide.some(([, pattern]) => pattern.test(raw));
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
  const matches = categoryMatches(raw, categories);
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
  if (guidance[topic]) text.push(guidance[topic]);
  else if (topic === "booking") text.push(booking);
  else if (section) text.push(section[2], explanation[topic]);
  else if (topic === "general")
    text.push(
      "Recycling recovers materials for new products and reduces landfill waste.",
      general,
    );
  if (
    topic === "catalog" ||
    topic === "sorting" ||
    matches.length ||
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
