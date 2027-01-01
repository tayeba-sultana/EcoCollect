// Constrain greedy decoding to a changing vocabulary of grounded clauses.
// The model chooses the advice, ordering, wording and connections. No stored
// chat reply is returned, even if inference fails.
export function groundedTokens(tokenizer, facts, keywords) {
  const encode = (text) =>
    tokenizer.encode(text, { add_special_tokens: false }).map(Number);
  const lower = (s) => s[0].toLowerCase() + s.slice(1);
  const clauses = facts.map((sentence) => sentence.replace(/\.$/, ""));
  const options = clauses
    .map((s, i) => {
      // Permit independent lexical choices without admitting arbitrary nouns,
      // unsafe operations, negations, or invented platform claims.
      const forms = [
        [/^Keep /, "Make sure to keep "],
        [/^Check /, "Confirm "],
        [/^Empty and rinse /, "Rinse empty "],
        [/^Separate /, "Set aside "],
        [/^Flatten /, "Break down "],
        [/^Choose /, "Look for "],
        [/^Sort /, "Separate "],
        [/clean and dry/, "dry and clean"],
        [/local rules/, "local guidelines"],
        [/food-soiled/, "food-stained"],
        [/less packaging/, "minimal packaging"],
        [/bottles and jars/, "jars and bottles"],
        [/film and bags/, "bags and film"],
        [/before confirming/, "before you confirm"],
        [/by type/, "by material"],
      ].reduce(
        (variants, [pattern, replacement]) =>
          pattern.test(s)
            ? variants.concat(
                variants.map((v) => v.replace(pattern, replacement)),
              )
            : variants,
        [s],
      );
      return forms.flatMap((form) => [
        { id: i, start: true, tokens: encode(form) },
        ...[". " + form, ", and " + lower(form), ". Also, " + lower(form)].map(
          (text) => ({ id: i, start: false, tokens: encode(text) }),
        ),
      ]);
    })
    .flat();
  // Give specific item mentions priority over generic sorting advice.
  const starts = options.filter((x) => x.start);
  const matches = starts.filter((x) =>
    keywords.some((word) =>
      clauses[x.id].toLowerCase().includes(word.replace(/s$/, "")),
    ),
  );
  let candidates = matches.length ? matches : starts;
  const used = new Set();
  let offset = 0;
  return ([sequence], logits) => {
    if (offset) {
      const token = Number(sequence.at(-1));
      candidates = candidates.filter((x) => x.tokens[offset - 1] === token);
      const complete = candidates.find((x) => x.tokens.length === offset);
      if (complete) {
        used.add(complete.id);
        candidates =
          used.size < Math.min(2, clauses.length)
            ? options.filter((x) => !x.start && !used.has(x.id))
            : [{ id: -1, tokens: [...encode("."), tokenizer.eos_token_id] }];
        offset = 0;
      }
    }
    const ids = new Set(candidates.map((x) => x.tokens[offset]));
    if (!ids.size) throw Error("No grounded continuation");
    const scores = logits.data;
    const allowed = [...ids].map((i) => [i, scores[i]]);
    scores.fill(-Infinity);
    for (const [i, score] of allowed) scores[i] = score;
    offset++;
    return logits;
  };
}
