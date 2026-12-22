import { useRef, useState } from 'react';
import { z } from 'zod';

import { AiPanel } from './ai-panel';
import { AlignmentCheck } from './alignment-check';
import { call, exportSong, loadConfig, loadSong, pickFolder, saveLyricsFile } from './api';
import { vocalOnset } from './engine';
import { useHistory } from './history';
import { Inspector } from './inspector';
import { LineBlocks } from './line-blocks';
import { toEnhancedLrc } from './lyrics-edit';
import { LyricsImport } from './lyrics-import';
import { LyricsView } from './lyrics-view';
import { sendSong } from './server';
import { SidePanel } from './side-panel';
import { Transport } from './transport';
import { toTtml } from './ttml';
import type { Song, Transcript } from './types';
import { useLyricsActions } from './use-lyrics-actions';
import { useSelection } from './use-selection';
import { useShortcuts } from './use-shortcuts';
import { useSongSession } from './use-song-session';

function sendTitle(analyzed: boolean, onServer: boolean): string {
  if (!analyzed) {
    return 'Processe a música antes de enviar';
  }
  return onServer
    ? 'O servidor já tem esta música; enviar cria outra cópia'
    : 'Envia a música pronta para a biblioteca do servidor';
}

function sendLabel(sending: boolean, onServer: boolean): string {
  if (sending) {
    return 'Enviando…';
  }
  return onServer ? 'Já no servidor · enviar de novo' : 'Enviar ao servidor';
}

function EditorBar({
  song,
  dirty,
  onSave,
  onExport,
  onExportLrc,
  onExportTtml,
  onImport,
  onSend,
  onServer,
  sending,
}: {
  song: Song;
  dirty: boolean;
  onSave: () => void;
  onExport: () => void;
  onExportLrc: () => void;
  onExportTtml: () => void;
  onImport: () => void;
  /** Present only while a server is connected. */
  onSend: (() => void) | null;
  /** The server already has this song. */
  onServer: boolean;
  sending: boolean;
}) {
  return (
    <header className="bar">
      <div>
        <h2>{song.title}</h2>
        <span className="muted">{song.artist}</span>
      </div>
      <div className="actions">
        <button type="button" onClick={onImport}>
          Importar letra
        </button>
        <button type="button" onClick={onExportLrc}>
          Exportar .lrc
        </button>
        <button type="button" onClick={onExportTtml}>
          Exportar .ttml
        </button>
        <button type="button" onClick={onExport}>
          Salvar projeto (.sabia)
        </button>
        {onSend === null ? null : (
          <button
            type="button"
            onClick={onSend}
            disabled={sending || !song.is_analyzed}
            title={sendTitle(song.is_analyzed, onServer)}
          >
            {sendLabel(sending, onServer)}
          </button>
        )}
        <button type="button" className="primary" onClick={onSave} disabled={!dirty}>
          Salvar
        </button>
      </div>
    </header>
  );
}

export function Editor({
  song,
  connected,
  onServer,
  onSongChanged,
  onInfoSaved,
}: {
  song: Song;
  connected: boolean;
  /** The server already has this song. */
  onServer: boolean;
  onSongChanged: (song: Song) => void;
  onInfoSaved: (song: Song) => void;
}) {
  const { loaded, transcript, setTranscript, status, setStatus } = useSongSession(song);
  const [dirty, setDirty] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sending, setSending] = useState(false);

  const engine = loaded?.engine ?? null;
  const { group, selection, select, setSelection, selectLine } = useSelection(transcript);
  const history = useHistory(transcript, setTranscript);
  const actions = useLyricsActions({
    engine,
    transcript,
    setTranscript,
    selection,
    group,
    setSelection,
    setDirty,
    history,
  });

  const toggle = async () => {
    if (engine === null) {
      return;
    }
    if (engine.playing) {
      engine.pause();
    } else {
      await engine.play();
    }
    setPlaying(engine.playing);
  };

  useShortcuts({
    toggle: () => void toggle(),
    skip: (seconds) => void engine?.seek(engine.position() + seconds),
    tap: actions.syncing ? actions.tap : null,
    release: actions.release,
    undo: history.undo,
    redo: history.redo,
    remove: actions.deleteSelected,
  });

  const save = async (lyrics: Transcript = transcript): Promise<boolean> => {
    setStatus('Salvando…');
    try {
      if (song.is_analyzed) {
        await call('save_transcript', z.null(), {
          fileHash: song.file_hash,
          segments: lyrics.segments,
        });
      } else {
        // A song that was never processed first needs its voice separated, which the engine does when it receives the lyrics.
        await call('provide_lrc', z.null(), {
          fileHash: song.file_hash,
          lrcText: toEnhancedLrc(lyrics),
          separateStems: true,
        });
        const updated = await loadSong(song.file_hash);
        if (updated !== undefined) {
          onSongChanged(updated);
        }
      }
      setDirty(false);
      setStatus('Salvo.');
      return true;
    } catch (failure) {
      setStatus(`Não foi possível salvar: ${String(failure)}`);
      return false;
    }
  };

  const exportNge = async () => {
    const saved = (await loadConfig()).export_dir;
    const folder =
      typeof saved === 'string' && saved !== ''
        ? saved
        : await pickFolder('Onde salvar o projeto (.sabia)');
    if (folder === null || folder === '') {
      return;
    }
    try {
      setStatus(`Exportado para ${await exportSong(song.file_hash, folder)}`);
    } catch (failure) {
      setStatus(`Não foi possível exportar: ${String(failure)}`);
    }
  };

  const sendToServer = async () => {
    if (dirty && !(await save())) {
      return;
    }
    setSending(true);
    setStatus('Enviando ao servidor…');
    try {
      await sendSong(song, null, `${song.artist} ${song.title}`);
      setStatus('Música enviada ao servidor.');
    } catch (failure) {
      setStatus(`Não foi possível enviar ao servidor: ${String(failure)}`);
    } finally {
      setSending(false);
    }
  };

  const exportLyrics = async (extension: 'lrc' | 'ttml') => {
    const content =
      extension === 'lrc' ? toEnhancedLrc(transcript) : toTtml(transcript, song.language);
    try {
      const saved = await saveLyricsFile(`${song.artist} - ${song.title}`, extension, content);
      if (saved !== null) {
        setStatus(`Letra salva em ${saved}`);
      }
    } catch (failure) {
      setStatus(`Não foi possível salvar a letra: ${String(failure)}`);
    }
  };

  const seekTo = (seconds: number) => void engine?.seek(seconds);

  const shiftLyrics = async (seconds: number, realign: boolean) => {
    const moved = actions.shiftAll(seconds);
    if (realign && (await save(moved))) {
      try {
        await call('realign', z.number(), {
          target: { kind: 'hashes', hashes: [song.file_hash] },
        });
        setStatus('Letra deslocada e salva; a IA está realinhando as palavras.');
      } catch (failure) {
        setStatus(`Não foi possível realinhar: ${String(failure)}`);
      }
    }
  };

  const suggestShift = (): number | null => {
    const onset = engine === null ? null : vocalOnset(engine);
    const first = transcript.segments[0]?.start;
    return onset === null || first === undefined ? null : onset - first;
  };

  // While the playhead is dragged the music stays quiet, then picks up where it was left.
  const resumeAfterScrub = useRef(false);
  const startScrub = () => {
    resumeAfterScrub.current = engine?.playing === true;
    engine?.pause();
    setPlaying(false);
  };
  const endScrub = async () => {
    if (resumeAfterScrub.current && engine !== null) {
      await engine.play();
      setPlaying(engine.playing);
    }
  };

  return (
    <section className="editor">
      <EditorBar
        song={song}
        dirty={dirty}
        onSave={() => void save()}
        onExport={() => void exportNge()}
        onExportLrc={() => void exportLyrics('lrc')}
        onExportTtml={() => void exportLyrics('ttml')}
        onImport={() => setImporting(true)}
        onSend={connected ? () => void sendToServer() : null}
        onServer={onServer}
        sending={sending}
      />

      {importing ? (
        <LyricsImport song={song} onClose={() => setImporting(false)} onImported={onSongChanged} />
      ) : null}

      <AlignmentCheck quality={transcript.quality} dirty={dirty} />

      <AiPanel
        song={song}
        separator={transcript.separator}
        dirty={dirty}
        onChanged={onSongChanged}
      />

      <div className="top">
        <SidePanel
          song={song}
          transcript={transcript}
          actions={actions}
          onSeek={seekTo}
          onSelectLine={selectLine}
          onInfoSaved={onInfoSaved}
          shift={{
            onShift: (seconds, realign) => void shiftLyrics(seconds, realign),
            suggestShift,
            canRealign: song.is_analyzed,
          }}
        />
        <div className="stage">
          <div className="preview">
            <LyricsView engine={engine} segments={transcript.segments} />
            {status === '' ? null : <p className="muted status">{status}</p>}
          </div>
          {loaded === null ? null : (
            <LineBlocks
              engine={loaded.engine}
              peaks={loaded.peaks}
              transcript={transcript}
              group={group}
              onSelect={select}
              onSeek={seekTo}
              onScrubStart={startScrub}
              onScrubEnd={() => void endScrub()}
            />
          )}
        </div>
      </div>

      {engine === null ? null : (
        <Transport
          engine={engine}
          playing={playing}
          lineStarts={transcript.segments.map((segment) => segment.start)}
          onToggle={() => void toggle()}
          onEnded={() => setPlaying(false)}
        />
      )}

      <div className="tools">
        <span className="history">
          <button
            type="button"
            disabled={!history.canUndo}
            title="Desfazer (Cmd/Ctrl+Z)"
            onClick={history.undo}
          >
            Desfazer
          </button>
          <button
            type="button"
            disabled={!history.canRedo}
            title="Refazer (Shift+Cmd/Ctrl+Z)"
            onClick={history.redo}
          >
            Refazer
          </button>
        </span>
        <Inspector
          transcript={transcript}
          selection={selection}
          group={group}
          position={() => engine?.position() ?? 0}
          onEdit={(change) => selection !== null && actions.editSelected(selection, change)}
          onRemove={actions.deleteSelected}
          onAddWord={actions.addWord}
          onSplit={actions.split}
          onMerge={actions.merge}
          onNudge={actions.nudge}
        />
      </div>
    </section>
  );
}
