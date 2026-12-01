/* Network and server noise, in plain words. A failed fetch or a bare status line ("Internal Server Error",
   "Failed to fetch") is never shown to a player: it becomes a line in the town's voice. Anything else passes
   through, because the server's own refusals ("not enough coins") are already sentences.

     notify(plainMessage(e.message))            // the store's notify() already does this
     <Empty title="...">{error}</Empty>          // and so does <Empty> for a string child            */
export function plainMessage(m: string): string {
  const t = (m ?? "").trim();
  if (/failed to fetch|networkerror|load failed|network request failed|network connection was lost|err_internet/i.test(t)) return "Cannot reach the town right now. Check your connection and try again.";
  if (/timed? ?out|timeout|aborted|the operation was aborted/i.test(t)) return "The town is slow to answer. Give it a moment and try again.";
  if (/^(internal server error|bad gateway|service unavailable|gateway time-?out|not found|method not allowed|unprocessable (entity|content)|too many requests|request failed|5\d\d|4\d\d)\b\.?$/i.test(t)
    || /^(internal server error|bad gateway|service unavailable|gateway time-?out)/i.test(t)) return "The town is not answering just now. Give it a moment and try again.";
  if (/unexpected token|is not valid json|json\.parse|unexpected end of/i.test(t)) return "The town sent back gibberish. Try again in a moment.";
  if (/dynamically imported module|importing a module script|loading chunk|chunkloaderror/i.test(t)) return "That door is stuck. Try it again.";
  return t;
}
