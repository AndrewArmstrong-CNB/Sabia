import { useState } from 'react';

import type { Selection, WordChange } from './lyrics-edit';
import type { Transcript } from './types';

type Props = {
  transcript: Transcript;
  selection: Selection | null;
  group: number[];
  position: () => number;
  onEdit: (change: WordChange) => void;
  onRemove: () => void;
  onAddWord: () => void;
  onSplit: (parts: string[], position: number | null) => void;
  onMerge: () => void;
  onNudge: (seconds: number) => void;
};

/** Syllables typed with hyphens ("mo-ment"); without one, the word is cut in the middle. */
const syllablesOf = (text: string): string[] => {
  const parts = text.split('-').filter((part) => part !== '');
  if (parts.length > 1) {
    return parts;
  }
  const word = text.replace(/-/g, '');
  const middle = Math.ceil(word.length / 2);
  return [word.slice(0, middle), word.slice(middle)].filter((part) => part !== '');
};

const NUDGE_SECONDS = 0.1;

function Nudge({ onNudge }: { onNudge: Props['onNudge'] }) {
  return (
    <span className="split">
      <button type="button" title="Adianta 0,1 s" onClick={() => onNudge(-NUDGE_SECONDS)}>
        −0,1 s
      </button>
      <button type="button" title="Atrasa 0,1 s" onClick={() => onNudge(NUDGE_SECONDS)}>
        +0,1 s
      </button>
    </span>
  );
}

function Split({
  word,
  position,
  onSplit,
}: {
  word: string;
  position: () => number;
  onSplit: Props['onSplit'];
}) {
  const [text, setText] = useState(word);
  return (
    <span className="split">
      <input
        value={text}
        aria-label="Sílabas, separadas por hífen"
        title="Separe as sílabas com hífen, por exemplo mo-ment. Sem hífen, a palavra é cortada ao meio."
        onChange={(event) => setText(event.target.value)}
      />
      <button
        type="button"
        title="Corta no ponto onde o cursor está, se ele estiver dentro da palavra"
        onClick={() => onSplit(syllablesOf(text), position())}
      >
        Dividir
      </button>
    </span>
  );
}

export function Inspector({
  transcript,
  selection,
  group,
  position,
  onEdit,
  onRemove,
  onAddWord,
  onSplit,
  onMerge,
  onNudge,
}: Props) {
  const word =
    selection === null ? undefined : transcript.segments[selection.segment]?.words[selection.word];
  if (group.length > 1) {
    return (
      <div className="inspector">
        <span>{group.length} palavras selecionadas</span>
        <Nudge onNudge={onNudge} />
        <button type="button" className="danger" onClick={onRemove}>
          Remover selecionadas
        </button>
      </div>
    );
  }
  if (word === undefined) {
    return (
      <div className="inspector muted">
        Selecione uma palavra (Shift para um trecho, Cmd/Ctrl para várias).
      </div>
    );
  }
  return (
    <div className="inspector">
      <label>
        Palavra
        <input value={word.word} onChange={(event) => onEdit({ word: event.target.value })} />
      </label>
      <label>
        Romaji / leitura
        <input
          value={word.reading ?? ''}
          onChange={(event) => onEdit({ reading: event.target.value })}
        />
      </label>
      <label>
        Início (s)
        <input
          type="number"
          step="0.01"
          value={word.start.toFixed(2)}
          onChange={(event) => onEdit({ start: Number(event.target.value) })}
        />
      </label>
      <label>
        Fim (s)
        <input
          type="number"
          step="0.01"
          value={word.end.toFixed(2)}
          onChange={(event) => onEdit({ end: Number(event.target.value) })}
        />
      </label>
      <button type="button" onClick={() => onEdit({ start: position() })}>
        Início = agora
      </button>
      <button type="button" onClick={() => onEdit({ end: position() })}>
        Fim = agora
      </button>
      <Nudge onNudge={onNudge} />
      <Split key={word.id} word={word.word} position={position} onSplit={onSplit} />
      <button type="button" onClick={onMerge}>
        Juntar com a próxima
      </button>
      <button type="button" onClick={onAddWord}>
        Nova palavra
      </button>
      <button type="button" className="danger" onClick={onRemove}>
        Remover
      </button>
    </div>
  );
}
