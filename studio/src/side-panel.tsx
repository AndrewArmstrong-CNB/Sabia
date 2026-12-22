import { useState } from 'react';

import { LyricsPanel } from './lyrics-panel';
import { SongInfo } from './song-info';
import type { Song, Transcript } from './types';
import type { useLyricsActions } from './use-lyrics-actions';

type Tab = 'info' | 'lyrics';

/** The left column: the song's details, or its lines to type, fix and sync. */
export function SidePanel({
  song,
  transcript,
  actions,
  onSeek,
  onSelectLine,
  onInfoSaved,
  shift,
}: {
  song: Song;
  transcript: Transcript;
  actions: ReturnType<typeof useLyricsActions>;
  onSeek: (seconds: number) => void;
  onSelectLine: (index: number) => void;
  onInfoSaved: (song: Song) => void;
  shift: {
    onShift: (seconds: number, realign: boolean) => void;
    suggestShift: () => number | null;
    canRealign: boolean;
  };
}) {
  const [tab, setTab] = useState<Tab>('info');

  return (
    <aside className="side">
      <nav className="tabs">
        <button
          type="button"
          className={tab === 'info' ? 'active' : ''}
          onClick={() => setTab('info')}
        >
          Informações
        </button>
        <button
          type="button"
          className={tab === 'lyrics' ? 'active' : ''}
          onClick={() => setTab('lyrics')}
        >
          Letra
        </button>
      </nav>
      {tab === 'info' ? (
        <SongInfo key={song.file_hash} song={song} onSaved={onInfoSaved} />
      ) : (
        <LyricsPanel
          fileHash={song.file_hash}
          transcript={transcript}
          syncing={actions.syncing}
          onSeek={onSeek}
          onSelectLine={onSelectLine}
          links={actions.links}
          onLink={actions.link}
          onUnlink={actions.unlink}
          onRename={actions.renameLine}
          onLane={actions.setLane}
          onSplitBacking={actions.splitBacking}
          onReadings={actions.setReadings}
          onNewReadings={actions.replaceReadings}
          onRemove={actions.deleteLine}
          onAdd={actions.addLine}
          onPaste={actions.useText}
          onToggleSync={actions.toggleSync}
          onTap={actions.tap}
          onShift={shift.onShift}
          suggestShift={shift.suggestShift}
          canRealign={shift.canRealign}
        />
      )}
    </aside>
  );
}
