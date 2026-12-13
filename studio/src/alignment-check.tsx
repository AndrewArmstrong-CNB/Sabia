import type { AlignmentQuality } from './types';

const SHOWN_LINES = 8;

/** Warns that the aligner's timing looks wrong somewhere, and where, so the operator checks before sending. */
export function AlignmentCheck({
  quality,
  dirty,
}: {
  quality: AlignmentQuality | undefined;
  /** Edited since it was aligned: the check no longer describes what is on screen. */
  dirty: boolean;
}) {
  if (quality === undefined || !quality.suspect || dirty) {
    return null;
  }
  const found = [
    quality.words_in_silence > 0 ? `${quality.words_in_silence} palavras em trechos sem voz` : null,
    quality.overlapping_words > 0 ? `${quality.overlapping_words} palavras sobrepostas` : null,
    quality.compressed_lines > 0 ? `${quality.compressed_lines} linhas espremidas` : null,
    quality.stretched_words > 0 ? `${quality.stretched_words} palavras esticadas` : null,
  ].filter((item) => item !== null);
  const lines = quality.flagged_lines.slice(0, SHOWN_LINES).map((line) => line + 1);

  return (
    <output className="notice">
      <strong>O alinhamento pode estar errado</strong>
      <span>{found.join(' · ')}</span>
      {lines.length > 0 ? (
        <span className="muted">
          Confira as linhas {lines.join(', ')}
          {quality.flagged_lines.length > SHOWN_LINES ? '…' : ''}
        </span>
      ) : null}
    </output>
  );
}
