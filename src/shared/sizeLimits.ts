// Upload size limits (docs/25 step 3): the one place they are kept, because sites change them.
//
// Discord, checked 2026-12-22 (owner's numbers, matched by several 2026 write-ups of Discord's File Attachments FAQ):
// free 20 MB (raised from 10 MB in August 2026), Nitro Basic 50 MB, Nitro 1 GB (raised from 500 MB in October 2026).
//
// 1 MB = 1,000,000 bytes here (owner, 2026-12-22): the smaller way of counting, so a file fits however a site counts.

export const SIZE_LIMITS_CHECKED = "2026-12-22";

/** One megabyte as the app counts it for limits. */
export const MB = 1_000_000;

export const SIZE_LIMITS: { id: string; label: string; mb: number }[] = [
  { id: "discord", label: "Discord (free)", mb: 20 },
  { id: "nitro-basic", label: "Discord Nitro Basic", mb: 50 },
  { id: "nitro", label: "Discord Nitro", mb: 1000 },
];

/** "20 MB", "1 GB", "1.5 GB". */
export function limitText(mb: number): string {
  return mb >= 1000 ? `${Number((mb / 1000).toFixed(2))} GB` : `${Number(mb.toFixed(2))} MB`;
}
