// Analysis pack sharing: the detector log plus the dashcam clips of a stretch of a ride.
//
// Why the old one-tap share did nothing (7 Dec, 38 clips / 4.2 GB):
//  * Browsers only open the share sheet from a tap, and only for a short time after it. The
//    old code read every clip out of storage first, so by the time it asked to share, the tap
//    had expired and the browser refused (NotAllowedError).
//  * Chrome shares at most 10 files at once and rejects .json files (it only shares images,
//    audio, video, PDF and text types), so canShare() was false and the code fell back to
//    39 automatic downloads, which browsers block after the first.
//  * Several GB in one share is more than the share sheet or the receiving app will take.
// Now: one tap prepares the pack (log and clip list), and each part (at most 10 files and a
// few hundred MB) is shared from its own tap, with the files already in hand.

export const PART_MAX_FILES = 10; // Chromium kMaxSharedFileCount
export const PART_MAX_BYTES = 400e6;

// items: [{ name, size }] in order (log first). Groups them into parts that each stay within
// maxFiles and maxBytes; a file larger than maxBytes gets a part of its own.
export function planShareParts(items, { maxFiles = PART_MAX_FILES, maxBytes = PART_MAX_BYTES } = {}) {
  const parts = [];
  let cur = null;
  for (const it of items) {
    const size = it.size || 0;
    if (!cur || cur.items.length >= maxFiles || (cur.items.length && cur.bytes + size > maxBytes)) {
      cur = { items: [], bytes: 0 };
      parts.push(cur);
    }
    cur.items.push(it);
    cur.bytes += size;
  }
  return parts;
}

// The detector log as a file the share sheet accepts: JSON where the browser shares it
// (iPhone), otherwise the same text as .txt (Chrome only shares text types it knows).
export function logFileName(base, canShareJson) {
  return canShareJson ? `${base}.json` : `${base}.json.txt`;
}

export const fmtMB = (bytes) => `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1e6))} MB`;
