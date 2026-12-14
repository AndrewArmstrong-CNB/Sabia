import { useState } from 'react';

import { confirmAction } from './api';
import { laneOf, readingsText, splitBacking, type Lane } from './lyrics-edit';
import { detectRepeats, type Repeat } from './lyrics-groups';
import type { Transcript } from './types';

type ShiftProps = {
  /** Moves all lyrics by this many seconds; `realign` asks the AI to refine the words afterwards. */
  onShift: (seconds: number, realign: boolean) => void;
  /** Seconds that would put the first line where the voice starts, or null when it cannot be told. */
  suggestShift: () => number | null;
  canRealign: boolean;
};

type Props = ShiftProps & {
  transcript: Transcript;
  syncing: boolean;
  onSeek: (seconds: number) => void;
  onSelectLine: (index: number) => void;
  links: Repeat[];
  onLink: (repeat: Repeat) => void;
  onUnlink: (key: string) => void;
  onRename: (index: number, text: string) => void;
  onLane: (index: number, lane: Lane) => void;
  onSplitBacking: () => void;
  onReadings: (text: string) => number[];
  onRemove: (index: number) => void;
  onAdd: (text: string) => void;
  onPaste: (text: string) => void;
  onToggleSync: () => void;
  onTap: () => void;
};

const stamp = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;

/** One line: its start time (click to jump there), its text (applied on leaving the field) and a delete button. */
const LANES: { value: Lane; label: string }[] = [
  { value: 'lead', label: 'Principal' },
  { value: 'duet', label: 'Dueto' },
  { value: 'both', label: 'Juntos' },
  { value: 'backing', label: 'Apoio' },
];

function Line({
  text,
  start,
  lane,
  onSeek,
  onRename,
  onLane,
  onRemove,
}: {
  text: string;
  start: number;
  lane: Lane;
  onSeek: () => void;
  onRename: (text: string) => void;
  onLane: (lane: Lane) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState(text);
  const commit = () => {
    if (draft.trim() !== '' && draft.trim() !== text) {
      onRename(draft);
    }
  };
  return (
    <li className="line-row">
      <button type="button" className="ghost stamp" onClick={onSeek} title="Ir para esta linha">
        {stamp(start)}
      </button>
      <input
        value={draft}
        aria-label="Texto da linha"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur();
          }
        }}
      />
      <select
        className="lane-select"
        value={lane}
        aria-label="Voz da linha"
        onChange={(event) =>
          onLane(LANES.find((option) => option.value === event.target.value)?.value ?? 'lead')
        }
      >
        {LANES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="ghost danger"
        aria-label="Apagar linha"
        title="Apagar linha"
        onClick={onRemove}
      >
        ✕
      </button>
    </li>
  );
}

/** One shift for all the lyrics, for audio that starts later or earlier than the lyrics' own timing. */
function ShiftLyrics({ onShift, suggestShift, canRealign }: ShiftProps) {
  const [seconds, setSeconds] = useState('0');
  const [realign, setRealign] = useState(true);
  const [note, setNote] = useState('');
  const value = Number(seconds);

  return (
    <div className="shift">
      <label>
        Deslocar toda a letra (s)
        <span className="row">
          <input
            type="number"
            step="0.1"
            value={seconds}
            onChange={(event) => setSeconds(event.target.value)}
          />
          <button
            type="button"
            title="Mede quando a voz separada começa e calcula o deslocamento"
            onClick={() => {
              const suggested = suggestShift();
              setNote(suggested === null ? 'Precisa da voz separada.' : '');
              if (suggested !== null) {
                setSeconds(suggested.toFixed(2));
              }
            }}
          >
            Sugerir
          </button>
        </span>
      </label>
      {note === '' ? null : <p className="muted hint">{note}</p>}
      {canRealign ? (
        <label className="inline">
          <input
            type="checkbox"
            checked={realign}
            onChange={(event) => setRealign(event.target.checked)}
          />
          Salvar e realinhar com IA
        </label>
      ) : null}
      <button
        type="button"
        className="primary"
        disabled={!Number.isFinite(value) || value === 0}
        onClick={() => {
          onShift(value, realign && canRealign);
          setSeconds('0');
        }}
      >
        Aplicar deslocamento
      </button>
    </div>
  );
}

/** Repeated sections (choruses) can be linked, so editing one occurrence edits all of them. */
function Repeats({
  transcript,
  links,
  onLink,
  onUnlink,
}: {
  transcript: Transcript;
  links: Repeat[];
  onLink: (repeat: Repeat) => void;
  onUnlink: (key: string) => void;
}) {
  const [found, setFound] = useState<Repeat[] | null>(null);
  const link = async (repeat: Repeat) => {
    if (await confirmAction('As outras repetições vão copiar os tempos da primeira. Continuar?')) {
      onLink(repeat);
    }
  };
  return (
    <div className="repeats">
      <button type="button" onClick={() => setFound(detectRepeats(transcript))}>
        Detectar refrões repetidos
      </button>
      {found?.length === 0 ? <p className="muted hint">Nenhum trecho se repete.</p> : null}
      <ul>
        {found?.map((repeat) => {
          const linked = links.some((known) => known.key === repeat.key);
          return (
            <li key={repeat.key}>
              <span title={repeat.sample}>
                {repeat.instances.length}× · {repeat.lines} linhas — {repeat.sample}
              </span>
              <button
                type="button"
                className={linked ? 'primary' : ''}
                title={
                  linked
                    ? 'Desligar: as repetições voltam a ser independentes'
                    : 'Ligar: as repetições passam a seguir a primeira, com o mesmo tempo'
                }
                onClick={() => (linked ? onUnlink(repeat.key) : void link(repeat))}
              >
                {linked ? 'Ligado' : 'Ligar'}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AddLine({ onAdd }: { onAdd: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form
      className="add-line"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() !== '') {
          onAdd(text);
          setText('');
        }
      }}
    >
      <input
        value={text}
        placeholder="Nova linha na posição atual"
        onChange={(event) => setText(event.target.value)}
      />
      <button type="submit" disabled={text.trim() === ''}>
        +
      </button>
    </form>
  );
}

/** Lines that mix lead words with words between parentheses can be split, the parenthesised part becoming backing vocals. */
function SplitBacking({ transcript, onSplit }: { transcript: Transcript; onSplit: () => void }) {
  const lines = splitBacking(transcript).segments.length - transcript.segments.length;
  return (
    <button
      type="button"
      disabled={lines === 0}
      title="Separa o que está entre ( ) numa linha de apoio, com o tempo das suas palavras"
      onClick={onSplit}
    >
      {lines === 0
        ? 'Nada entre ( ) para separar'
        : `Separar o que está entre ( ) como apoio (${lines})`}
    </button>
  );
}

/** The romanized readings of the whole lyrics in one text: one line per lyric line, one entry per word. */
function Readings({
  transcript,
  onApply,
}: {
  transcript: Transcript;
  onApply: (text: string) => number[];
}) {
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState('');
  if (text === null) {
    return (
      <button type="button" onClick={() => setText(readingsText(transcript))}>
        Romaji do texto todo…
      </button>
    );
  }
  return (
    <div className="paste">
      <textarea
        value={text}
        aria-label="Romaji do texto todo"
        onChange={(event) => setText(event.target.value)}
      />
      <p className="muted hint">
        Uma linha por linha da letra e uma leitura por palavra, separadas por espaço. Onde a leitura
        for igual à palavra, ela não é guardada. Linhas com outra quantidade de palavras ficam como
        estavam.
      </p>
      {note === '' ? null : <p className="error">{note}</p>}
      <div className="row">
        <button
          type="button"
          className="primary"
          onClick={() => {
            const skipped = onApply(text);
            if (skipped.length === 0) {
              setText(null);
              setNote('');
            } else {
              setNote(`Não bateram com as palavras, linhas: ${skipped.join(', ')}.`);
            }
          }}
        >
          Aplicar
        </button>
        <button
          type="button"
          onClick={() => {
            setText(null);
            setNote('');
          }}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

function PasteLyrics({ onPaste }: { onPaste: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Colar letra sem tempos…
      </button>
    );
  }
  return (
    <div className="paste">
      <textarea
        value={text}
        placeholder={'Uma linha por linha cantada.\nDepois use "Sincronizar tocando".'}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={text.trim() === ''}
          onClick={() => {
            onPaste(text);
            setOpen(false);
            setText('');
          }}
        >
          Usar esta letra
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

export function LyricsPanel({
  transcript,
  syncing,
  onSeek,
  onSelectLine,
  links,
  onLink,
  onUnlink,
  onRename,
  onLane,
  onSplitBacking,
  onReadings,
  onRemove,
  onAdd,
  onPaste,
  onToggleSync,
  onTap,
  onShift,
  suggestShift,
  canRealign,
}: Props) {
  return (
    <div className="lyrics-panel">
      <ShiftLyrics onShift={onShift} suggestShift={suggestShift} canRealign={canRealign} />
      <div className="sync">
        <button
          type="button"
          className={syncing ? 'primary' : ''}
          onClick={onToggleSync}
          disabled={transcript.segments.length === 0}
        >
          {syncing ? 'Parar de sincronizar' : 'Sincronizar tocando'}
        </button>
        {syncing ? (
          <button type="button" className="primary tap" onClick={onTap}>
            Marcar palavra (Enter)
          </button>
        ) : null}
      </div>
      {syncing ? (
        <p className="muted hint">
          Toque a música e marque cada palavra (Enter) no instante em que ela começa. A palavra em
          destaque na linha do tempo é a próxima.
        </p>
      ) : null}
      <ul className="lines">
        {transcript.segments.map((segment) => (
          <Line
            key={`${segment.words[0]?.id ?? segment.start}-${segment.text}`}
            text={segment.text}
            start={segment.start}
            lane={laneOf(segment)}
            onSeek={() => {
              onSeek(segment.start);
              onSelectLine(transcript.segments.indexOf(segment));
            }}
            onRename={(text) => onRename(transcript.segments.indexOf(segment), text)}
            onLane={(lane) => onLane(transcript.segments.indexOf(segment), lane)}
            onRemove={() => onRemove(transcript.segments.indexOf(segment))}
          />
        ))}
      </ul>
      <Repeats transcript={transcript} links={links} onLink={onLink} onUnlink={onUnlink} />
      <SplitBacking transcript={transcript} onSplit={onSplitBacking} />
      <Readings transcript={transcript} onApply={onReadings} />
      <AddLine onAdd={onAdd} />
      <PasteLyrics onPaste={onPaste} />
    </div>
  );
}
