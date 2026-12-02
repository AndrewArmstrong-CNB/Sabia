import { useState } from 'react';

import type { Selection } from './lyrics-edit';
import type { Transcript } from './types';

type Props = {
  transcript: Transcript;
  selection: Selection | null;
  group: number[];
  position: () => number;
  onEdit: (change: { word?: string; start?: number; end?: number }) => void;
  onRemove: () => void;
  onAddWord: () => void;
  onSplit: (parts: string[], position: number | null) => void;
  onMerge: () => void;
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
}: Props) {
  const word =
    selection === null ? undefined : transcript.segments[selection.segment]?.words[selection.word];
  if (group.length > 1) {
    return (
      <div className="inspector">
        <span>{group.length} palavras selecionadas — arraste para mover juntas.</span>
        <button type="button" className="danger" onClick={onRemove}>
          Remover selecionadas
        </button>
      </div>
    );
  }
  if (word === undefined) {
    return (
      <div className="inspector muted">
        Selecione uma palavra na linha do tempo (Shift para um trecho, Cmd/Ctrl para várias).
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
