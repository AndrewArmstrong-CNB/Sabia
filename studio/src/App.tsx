import { useState } from 'react';

import { Editor } from './editor';
import { SettingsPanel } from './settings-panel';
import { SongList } from './song-list';
import type { Song } from './types';
import { useNode } from './use-node';

export function App() {
  const [song, setSong] = useState<Song | null>(null);
  const [version, setVersion] = useState(0);
  const [library, setLibrary] = useState(0);
  const [settings, setSettings] = useState(false);
  const node = useNode();
  const waiting = node.requests.filter((request) => request.status === 'approved').length;

  return (
    <div className="shell">
      {settings ? <SettingsPanel node={node} onClose={() => setSettings(false)} /> : null}
      <SongList
        key={library}
        selected={song?.file_hash ?? null}
        onSelect={setSong}
        onDeleted={(hash) => setSong((current) => (current?.file_hash === hash ? null : current))}
        onRefresh={() => setLibrary((current) => current + 1)}
        onSettings={() => setSettings(true)}
        waiting={waiting}
        node={node}
      />
      {song === null ? (
        <div className="placeholder muted">Escolha uma música na lista.</div>
      ) : (
        <Editor
          key={`${song.file_hash}-${version}`}
          song={song}
          connected={node.link !== null}
          onServer={node.onServer({
            title: song.title,
            artist: song.artist,
            fileHash: song.file_hash,
          })}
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
