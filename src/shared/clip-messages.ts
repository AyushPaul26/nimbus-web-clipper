/**
 * The words for a clip's outcome, shared by the popup, the quick-clip toast and
 * the PDF line composer so one operation never gets two vocabularies.
 */

export const RATE_LIMITED_TEXT = "Nimbus is busy — queued, will retry shortly.";

export const QUEUED_TEXT = "Saved offline — will sync when Nimbus is back.";

export const NOT_PAIRED_TEXT = "Pair a browser first (Options).";
export const UNAUTHORIZED_TEXT = "Pairing expired — re-pair in Options.";
export const UNREACHABLE_TEXT = "Can't reach Nimbus — is the gateway running?";

export const CLIP_ERROR_TEXT: Record<string, string> = {
  not_paired: NOT_PAIRED_TEXT,
  unauthorized: UNAUTHORIZED_TEXT,
  invalid_request: "Couldn't save this page.",
  payload_too_large: "Too large for Nimbus to save.",
  unreachable: UNREACHABLE_TEXT,
  // handleClip queues `unreachable` / `server_error`, so those normally surface as
  // the offline wording. They stay as a fallback: quickClip also synthesises a bare
  // (un-queued) server_error when the clip call itself rejects.
  server_error: "Nimbus had an error saving this.",
};

/** Only the extension's own popup can show a previous page title. */
export function queuedClipText(
  reason: string,
  droppedCount?: number,
  droppedTitle?: string,
): string {
  const base = reason === "rate_limited" ? RATE_LIMITED_TEXT : QUEUED_TEXT;
  if (droppedCount === undefined || !Number.isSafeInteger(droppedCount) || droppedCount < 1) {
    return base;
  }
  const detail =
    droppedCount === 1
      ? "the oldest saved clip was removed."
      : `the oldest ${droppedCount} saved clips were removed.`;
  return `${base} Queue limit reached: ${detail}${droppedTitle ? ` “${droppedTitle}”` : ""}`;
}
