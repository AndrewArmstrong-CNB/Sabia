import { z } from 'zod';

const releaseSchema = z.object({
  tag_name: z.string(),
  html_url: z.string(),
  name: z.string().nullable(),
  body: z.string().nullable(),
  published_at: z.string().nullable(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});

export const releasesSchema = z.array(releaseSchema);

export type Update = { version: string; url: string; notes: string; published: string | null };

/** Studio's releases are tagged `studio-v<major>.<minor>.<patch>`, apart from the server's own `v*` tags. */
const STUDIO_TAG = /^studio-v(\d+)\.(\d+)\.(\d+)$/;
const PLAIN = /^(\d+)\.(\d+)\.(\d+)/;
const RELEASE_PAGE = 'https://github.com/AndrewArmstrong-CNB/Sabia/';

const numbers = (match: RegExpMatchArray | null): [number, number, number] | null =>
  match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];

/** Whether `candidate` is a later version than `current` (both `major.minor.patch`). */
export function isNewer(candidate: string, current: string): boolean {
  const next = numbers(PLAIN.exec(candidate));
  const now = numbers(PLAIN.exec(current));
  if (next === null || now === null) {
    return false;
  }
  for (const [index, part] of next.entries()) {
    const other = now[index] ?? 0;
    if (part !== other) {
      return part > other;
    }
  }
  return false;
}

/** The highest published (not draft, not pre-release) Studio release, or null when there is none. */
export function latestStudio(releases: z.infer<typeof releasesSchema>): Update | null {
  let best: Update | null = null;
  for (const release of releases) {
    const version = numbers(STUDIO_TAG.exec(release.tag_name));
    const safeLink = release.html_url.startsWith(RELEASE_PAGE);
    if (release.draft || release.prerelease || version === null || !safeLink) {
      continue;
    }
    const text = version.join('.');
    if (best === null || isNewer(text, best.version)) {
      best = {
        version: text,
        url: release.html_url,
        notes: (release.body ?? '').slice(0, 800),
        published: release.published_at,
      };
    }
  }
  return best;
}
