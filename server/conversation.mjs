export const scopeReply = "I specialize in EcoCollect, recycling and waste management. Try describing an item you want to sort or asking how to request a pickup.";

// Match whole turns only. "Hi, can I recycle glass?" still needs inference.
export function casualReply(text) {
  const line = text.toLowerCase().replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const rest = line.replace(/^(?:hi+|hello+|hey+|good (?:morning|afternoon|evening)|greetings)(?: there| ecocollect| assistant| bot)?(?: |$)/, "");
  if (!rest && line)
    return "Hello! What would you like to recycle today? I can also help you arrange a pickup.";
  if (/^(?:thanks(?: a lot| so much| for (?:your help|helping))?|thank you(?: very much| so much| for your help)?|many thanks|thx|ty|much appreciated)$/.test(rest))
    return "You're welcome! Happy to help.";
  if (/^(?:(?:thanks|thank you) )?(?:bye(?: bye)?|good ?bye|see you(?: later| soon)?|take care|good night|have a nice day)$/.test(rest))
    return "Goodbye! Have a great day.";
  if (/^(?:how (?:are you|are things|is it going|s it going|are u)(?: doing| today)?|hows it going|whats up)$/.test(rest))
    return "I'm ready to help! What would you like to know about recycling or EcoCollect?";
  if (/^(?:who are you|what can you do|help|can you help me)$/.test(rest))
    return scopeReply;
  if (/^(?:ok(?:ay)?|got it|great|cool|nice|alright)$/.test(rest))
    return "Glad to help. Feel free to ask another question.";
}
