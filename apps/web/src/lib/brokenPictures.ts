/**
 * Report a picture the chat's browser could not draw.
 *
 * The server can prove two of the three ways a markdown picture ends as a
 * caption — no file behind the path, or a file the route only downloads (see
 * `brokenPictures` in the server's `messageSnapshots`). The third one only the
 * browser knows: the bytes are not the picture they claim to be (a saved error
 * page, a half-written screenshot), so the route serves them and the element
 * draws nothing. `<img>` says so once per mount, and this is where that fact
 * leaves the page.
 *
 * Reported once per element and chat per page load: a re-render or a scroll
 * retries nothing, and the server keeps the note anyway. A failed picture is
 * reported with the message it belongs to — the server judges whether that
 * message is still the chat's newest answer, because a picture of an old answer
 * is history, not the model's last link.
 */
const reported = new Set<string>();

/** `src` is the markdown destination as written: a path or a URL, the server
 *  decides which — and so it is the same string the reader sees in the note. */
export function reportBrokenPicture(
  sessionId: string | null,
  messageId: string | null,
  src: string,
): void {
  const destination = src.trim();
  if (!sessionId || !destination) return;
  const key = `${sessionId}\n${messageId ?? ""}\n${destination}`;
  if (reported.has(key)) return;
  reported.add(key);
  void fetch(`/api/sessions/${encodeURIComponent(sessionId)}/picture-failed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(messageId ? { src: destination, messageId } : { src: destination }),
    // The answer is a note for the model, not something the reader waits for.
  }).catch(() => {
    // Offline, a restart, a closed page: the note is lost, and the next picture
    // that fails says the same thing again.
    reported.delete(key);
  });
}
