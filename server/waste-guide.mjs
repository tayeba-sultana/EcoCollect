import { z } from "zod";
import { check } from "./domain.mjs";

// General guidance adapted from https://www.epa.gov/recycle/how-do-i-recycle-common-recyclables
// Local collection rules and EcoCollect's active catalog determine acceptance.
export const guide = [
  [
    "plastic",
    /\b(plastics?|pet|hdpe|shampoo|yogurt|polythene|polyethylene|water bottles?|detergent|wrappers?|plastic bags?)\b/,
    "Empty and rinse plastic bottles and tubs. Keep film and bags separate from rigid plastic. Check which types your local program takes.",
  ],
  [
    "paper",
    /\b(paper|cardboard|cartons?|magazines?|newspapers?|books?|boxes|box|envelopes?|pizza|receipts?)\b/,
    "Flatten cardboard boxes. Keep paper clean and dry. Separate greasy or food-soiled parts and check local rules for coated paper.",
  ],
  [
    "glass",
    /\b(glass|jars?|mirrors?|ceramics?|porcelain|windows?|wine bottles?)\b/,
    "Empty and rinse intact glass bottles and jars. Keep mirrors, window glass, broken glass and ceramics separate from container glass.",
  ],
  [
    "metal",
    /\b(metals?|alumin[i]?um|tin|steel|cans|soda can|food can|drink can|foil|scrap)\b/,
    "Empty and rinse metal food and drink cans. Keep scrap metal and pressurized containers separate. Check local rules for foil.",
  ],
  [
    "organic",
    /\b(organic|food scraps?|vegetables?|peels?|compost|leaves|fruit)\b/,
    "Separate fruit and vegetable scraps for composting where available. Keep food out of dry recyclables.",
  ],
  [
    "electronics",
    /\b(batter(y|ies)|electronics?|e-waste|phones?|chargers?|laptops?|computers?|paint|chemicals?|bulbs?)\b/,
    "Keep batteries, electronics, bulbs and chemicals out of household recycling. Ask the local authority about specialist drop-off facilities.",
  ],
  [
    "waste reduction",
    /\b(reduce|less|avoid|reuse|reusable|tips?|prevent|reducing|reduction|zero waste|repair|donate)\b/,
    "Carry reusable bags and refillable bottles. Repair or donate usable goods. Choose products with less packaging.",
  ],
];
export const booking =
  "Sign in as a customer. Open Dashboard → Request pickup. Choose an active service area, address, preferred date and time slot. Enter estimated kilograms for each category. Review the rates and estimated fee, then confirm.";
export const general =
  "Sort materials by type. Empty food and drink containers. Keep paper dry. Check local recycling rules before mixing materials.";
export const explanation = {
  plastic:
    "Plastic packaging varies by resin and shape. Recyclers sort compatible items, wash them and turn them into flakes or pellets.",
  glass:
    "Container glass can be crushed into cullet and remelted. Ceramics and some other glass products can contaminate the melt.",
  metal:
    "Steel and aluminum are sorted separately, melted and formed into new metal products.",
  paper:
    "Paper mills mix recovered paper with water to separate the fibers, remove contaminants and form new sheets.",
  organic:
    "Composting breaks down suitable organic scraps into a soil amendment.",
};
const privateQuery =
  /\b(password|token|invoice|payment|transaction|refund|balance|statistics|stats|revenue|tracking|track|status|account|history|orders?|phone number|how many|my requests?|my pickups?)\b|@|\d{5}|\b(?:pi|cs)_/i;
const schema = z.strictObject({
  messages: z
    .array(
      z
        .strictObject({
          role: z.enum(["user", "model"]),
          text: z.string().trim().min(1).max(1600),
        })
        .refine((m) => m.role === "model" || m.text.length <= 800),
    )
    .min(1)
    .max(9),
});
export function parseChat(body) {
  const { messages } = schema.parse(body);
  check(
    messages.every(
      (m, i) => m.role === ((messages.length - i) % 2 ? "user" : "model"),
    ),
    400,
    "Send alternating messages ending with a question.",
  );
  check(
    !privateQuery.test(messages.at(-1).text),
    400,
    "Use your dashboard for private records. Keep personal details and payment information out of chat.",
  );
  return messages;
}

// Use only public topic labels and vetted guidance in the child. Never forward
// raw conversation text, identifiers, account fields or client-supplied roles.
export function prepare(messages, categories) {
  const questions = messages
    .filter((m) => m.role === "user")
    .map((m) => m.text.toLowerCase());
  const last = questions.at(-1);
  const pickup =
    /\b(pickup|pick up|book|booking|schedule|collection request|request collection|request a collection)\b/.test(
      last,
    ) ||
    (/\b(then|next|what else|instructions|time slot)\b/.test(last) &&
      /pickup|booking/.test(questions.at(-2) ?? ""));
  const catalog =
    /\b(accepted|accept|available|categories|collect|materials|take|supported|allowed)\b/.test(
      last,
    );
  const find = (text) => guide.filter(([, pattern]) => pattern.test(text));
  let topics = find(last);
  const matched = categories.filter(
    (c) =>
      last.includes(c.name.toLowerCase()) ||
      c.examples?.some((e) => e.length > 2 && last.includes(e.toLowerCase())),
  );
  if (!topics.length && matched.length)
    topics = find(matched.map((c) => c.name.toLowerCase()).join(" "));
  if (
    !topics.length &&
    !pickup &&
    (!catalog || /\b(it|them|these|that|those)\b/.test(last))
  )
    topics =
      questions
        .slice(0, -1)
        .reverse()
        .map(find)
        .find((rows) => rows.length) ?? [];
  const names = topics.map(([name]) => name);
  const relevant = categories.filter((c) => {
    const name = c.name.toLowerCase();
    return (
      matched.includes(c) ||
      names.includes(name) ||
      find(name).some(([topic]) => names.includes(topic))
    );
  });
  const notes =
    topics
      .slice(0, 4)
      .map((x) => x[2])
      .join(" ") || general;
  const facts = notes.split(/(?<=\.) /);
  if (pickup)
    facts.unshift(
      "Separate each material before packing.",
      "Estimate each category in kilograms.",
      "Review the estimated cost before confirming.",
      "Choose a preferred date and time slot.",
    );
  const focus =
    names.join(" and ") ||
    (pickup ? "preparing a recycling pickup" : "sorting recyclable waste");
  const terms = last.match(
    /\b(?:flatten|dirty|greasy|coated|food|dry|wet|rinse|clean|newspapers?|cardboard|bags?|boxes|cans?|bottles?|jars?|broken|foil|film|scrap|rules|reuse|repair|donate|reduce|recycle|sort|prepare|pickup|price|time|weight|date)\b/g,
  );
  const active = names.filter((n) =>
    relevant.some((c) => c.name.toLowerCase() === n),
  );
  const keywords = [...new Set(terms)].slice(0, 8);
  const prompt = {
    facts,
    keywords,
    turns: [
      {
        role: "system",
        content:
          "You are a waste management assistant. Use only the supplied facts. Give one sentence of practical advice. Never report personal records, transactions or statistics.",
      },
      {
        role: "user",
        content:
          "Facts: " +
          facts.join(" ") +
          (active.length
            ? "\nMatching active categories: " + active.join(", ")
            : "") +
          "\nWhat should I do about " +
          focus +
          "? Key terms: " +
          keywords.join(", "),
      },
    ],
  };
  const context = [];
  if (!pickup && !catalog) {
    const definitions = names.map((n) => explanation[n]).filter(Boolean);
    if (definitions.length) context.push(definitions.join(" "));
    else if (!names.length)
      context.push(
        "Recycling recovers materials for new products and reduces landfill waste.",
      );
  }
  if (pickup) context.push(booking);
  if (
    catalog ||
    pickup ||
    relevant.length ||
    names.some((n) => n !== "waste reduction")
  ) {
    const rows = relevant.length ? relevant : categories;
    const entries = rows.map(
      (c) =>
        c.name +
        (c.examples?.length
          ? " (" + c.examples.slice(0, 3).join(", ") + ")"
          : ""),
    );
    context.push(
      !entries.length
        ? "No active categories are listed."
        : (relevant.length
            ? "Possible active categories"
            : "Active categories") +
            " · " +
            entries.join("; ").slice(0, 550) +
            ". Check Waste categories for item restrictions.",
    );
  }
  return { prompt, context };
}
export function answer({ text }, { context }) {
  const tip = text
    .trim()
    .slice(0, 550)
    .split(/(?<=[.!?])\s+/)
    .filter(
      (sentence) =>
        /[.!?]$/.test(sentence) &&
        !/[\d@<>%$]|https?:|\b(?:ecocollect|accounts?|customers?|status|collect(?:ed|ion)?|requests?|records?|pickups?|transactions?|payments?|paid|fee|money|order|statistics|revenue|booked|scheduled|we|our|accepted|accepts?)\b/i.test(
          sentence,
        ),
    )
    .slice(0, 2)
    .join(" ");
  check(
    tip.length >= 10,
    502,
    "The model could not produce a reliable answer. Try rephrasing your recycling question.",
  );
  return [tip, ...context].join("\n\n").slice(0, 1600);
}
