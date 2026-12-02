import { useState } from 'react';

import { Editor } from './editor';
import { SongList } from './song-list';
import type { Song } from './types';

export function App() {
  const [song, setSong] = useState<Song | null>(null);
  const [version, setVersion] = useState(0);
  const [library, setLibrary] = useState(0);

  return (
    <div className="shell">
      <SongList
        key={library}
        selected={song?.file_hash ?? null}
        onSelect={setSong}
        onRefresh={() => setLibrary((current) => current + 1)}
      />
      {song === null ? (
        <div className="placeholder muted">Escolha uma música na lista.</div>
      ) : (
        <Editor
          key={`${song.file_hash}-${version}`}
          song={song}
          onInfoSaved={(updated) => {
            setSong(updated);
            setLibrary((current) => current + 1);
          }}
          onSongChanged={(updated) => {
            setSong(updated);
            setVersion((current) => current + 1);
          }}
        />
      )}
    </div>
  );
}
