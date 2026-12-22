/**
 * Playback session: audio engine, visual background, lyrics HUD, and pause overlay.
 * Route shell (`Playback`) keys this session so state resets for every queued entry.
 *
 * `PlaybackInner` itself is the provider shell; `PlaybackLayout` is the
 * presentational tree that consumes the playback contexts via hooks.
 */

import { useCallback } from 'react';

import type { PlaybackControl, PlaybackOptions, PlaybackProgress } from '@/bridge/playback-remote';
import type { PlaybackPlayer } from '@/bridge/playback-session';
import type { PlaybackCommand, PlaybackStatus } from '@/bridge/playback-status';
import { Background } from '@/features/playback/components/background';
import { ResultDialog } from '@/features/playback/components/dialogs/result';
import { DuetLegend } from '@/features/playback/components/duet-legend';
import { LyricsDisplay } from '@/features/playback/components/lyrics-display';
import { PauseOverlay } from '@/features/playback/components/pause-overlay';
import { PitchGraph } from '@/features/playback/components/pitch-graph';
import { PlaybackHud } from '@/features/playback/components/playback-hud';
import { StartOverlays } from '@/features/playback/components/start-overlays';
import {
  isPitchGuideTheme,
  isPixabayTheme,
  themeKey,
  themeName,
} from '@/features/playback/components/theme';
import { usePlaybackInput, usePlaybackResult } from '@/features/playback/hooks';
import { usePlaybackConfigPersist } from '@/features/playback/hooks/use-playback-config-persist';
import { usePlaybackRemote } from '@/features/playback/hooks/use-playback-remote';
import {
  usePlaybackRemoteControls,
  usePlaybackRemotePublisher,
} from '@/features/playback/hooks/use-playback-remote-controls';
import { playbackActions, playbackExitLabelKey } from '@/features/playback/lib/playback-actions';
import { DEFAULT_QUEUE_COUNTDOWN_SEC } from '@/features/playback/lib/queue-countdown';
import { FLAVORS, videoFlavorLabel } from '@/features/playback/lib/video-flavor';
import {
  PlaybackProviders,
  usePlaybackMicActions,
  usePlaybackMicState,
  usePlaybackThemeActions,
  usePlaybackThemeState,
  usePlaybackTranscriptActions,
  usePlaybackTranscriptState,
  usePlaybackTransportActions,
  usePlaybackTransportState,
} from '@/features/playback/providers';
import { usePlaybackStartupState } from '@/features/playback/providers/playback-startup-context';
import { findCurrentSegment } from '@/features/playback/utils/lyrics-gap';
import { DEFAULT_GAP_COUNTDOWN_SEC, ScreenHud } from '@/features/screen/screen-hud';
import { isScreenMode } from '@/features/screen/screen-mode';
import { t } from '@/i18n';
import type { AppConfig } from '@/types/AppConfig';
import type { Song } from '@/types/Song';

export type PlaybackInnerProps = {
  song: Song;
  config: AppConfig | null;
  queuePlayback: boolean;
  queuedBy?: string;
  sessionPlayback: boolean;
  players?: readonly PlaybackPlayer[];
};

type PlaybackLayoutProps = PlaybackInnerProps;

function displaySettings(config: AppConfig | null) {
  return {
    lyricsVerticalPosition: config?.lyrics_vertical_position ?? 'bottom',
    lyricsHorizontalPosition: config?.lyrics_horizontal_position ?? 'center',
    lyricsScale: config?.lyrics_scale,
    lyricsStyle: config?.lyrics_style,
    pitchGraphScale: config?.pitch_graph_scale,
    lyricsRomanizationMode: config?.lyrics_romanization_mode ?? 'enabled',
  };
}

type VolumeControl = Extract<PlaybackControl, { type: 'set-guide-volume' | 'set-master-volume' }>;

const isVolumeControl = (control: PlaybackControl): control is VolumeControl =>
  control.type === 'set-guide-volume' || control.type === 'set-master-volume';

function PlaybackLayout({
  song,
  config,
  queuePlayback,
  queuedBy,
  sessionPlayback,
  players,
}: PlaybackLayoutProps) {
  const { paused, isPlaying, duration, guideVolume, masterVolume, guideAvailable } =
    usePlaybackTransportState();
  const {
    getCurrentTime,
    subscribe,
    seek,
    setGuideVolume,
    setMasterVolume,
    handlePause,
    handleContinue,
    handleExit,
  } = usePlaybackTransportActions();
  const transcript = usePlaybackTranscriptState();
  const { segments } = transcript;
  const transcriptActions = usePlaybackTranscriptActions();
  const { started, countdown } = usePlaybackStartupState();
  const { theme, themes, videoFlavor } = usePlaybackThemeState();
  const themeActions = usePlaybackThemeActions();
  const mic = usePlaybackMicState();
  const micActions = usePlaybackMicActions();
  const persistConfig = usePlaybackConfigPersist(config);
  const {
    lyricsVerticalPosition,
    lyricsHorizontalPosition,
    lyricsScale,
    lyricsStyle,
    pitchGraphScale,
    lyricsRomanizationMode,
  } = displaySettings(config);
  const screen = isScreenMode();
  const hudPosition = lyricsVerticalPosition === 'top' ? 'bottom' : 'top';

  const result = usePlaybackResult(song, queuePlayback, players ?? []);
  usePlaybackInput(config, !result.open);

  // One state object feeds the host modals and the phone remote, so both offer
  // exactly the same actions.
  const status: PlaybackStatus = {
    active: true,
    paused,
    finished: result.open,
    hasNext: result.onNext !== undefined,
    sessionPlayback,
  };
  const actions = playbackActions(status);
  const runCommand = useCallback(
    (command: PlaybackCommand) => {
      switch (command) {
        case 'pause':
          handlePause();
          return;
        case 'resume':
          handleContinue();
          return;
        case 'next':
          result.onNext?.();
          return;
        case 'exit':
          handleExit();
      }
    },
    [handleContinue, handleExit, handlePause, result],
  );

  usePlaybackRemote(status, {
    pause: handlePause,
    resume: handleContinue,
    next: () => result.onNext?.(),
    exit: handleExit,
  });

  // The phone mirrors this snapshot: position and time-derived skip flags are
  // read live, everything else follows the host providers directly.
  const readProgress = (): PlaybackProgress => {
    const position = Math.max(0, getCurrentTime());
    const line = segments.length > 0 ? findCurrentSegment(segments, position, 0) : -1;

    return {
      active: true,
      playing: isPlaying,
      paused,
      finished: result.open,
      hasNext: result.onNext !== undefined,
      sessionPlayback,
      positionMs: Math.round(position * 1000),
      durationMs: Math.round(duration * 1000),
      skipIntro: position < transcript.firstSegmentStart - transcript.introSkipLeadSec,
      skipOutro: !result.open && position > transcript.lastSegmentEnd + 1,
      previousLineMs: line > 0 ? Math.round(segments[line - 1].start * 1000) : null,
      nextLineMs:
        line >= 0 && line < segments.length - 1
          ? Math.round(segments[line + 1].start * 1000)
          : null,
    };
  };

  const remoteOptions: PlaybackOptions = {
    guideVolume,
    masterVolume,
    guideAvailable,
    multiplayer: mic.multiplayer,
    micAvailable: true,
    micEnabled: mic.micUserEnabled,
    micMonitorEnabled: mic.micMonitorUserEnabled,
    selectedMicId: mic.selectedMicId,
    microphones: mic.devices.map(({ deviceId, label }) => ({ deviceId, label })),
    themes: themes.map((candidate) => ({
      key: themeKey(candidate),
      label:
        candidate.kind === 'pixabay'
          ? t('playback.theme.pixabayVideo')
          : themeName(candidate, videoFlavor),
    })),
    themeKey: themeKey(theme),
    flavors: FLAVORS.map((flavor) => ({ key: flavor, label: videoFlavorLabel(flavor) })),
    flavorKey: videoFlavor,
    flavorAvailable: isPixabayTheme(theme),
  };

  usePlaybackRemotePublisher(readProgress, remoteOptions, subscribe);

  const applyVolume = (control: VolumeControl) => {
    const volume = Math.max(0, Math.min(1, control.volume));
    if (control.type === 'set-guide-volume') {
      setGuideVolume(volume);
      persistConfig({ guide_volume: volume });
    } else {
      setMasterVolume(volume);
      persistConfig({ master_volume: volume });
    }
  };

  usePlaybackRemoteControls((control) => {
    if (isVolumeControl(control)) {
      applyVolume(control);
      return;
    }
    switch (control.type) {
      case 'seek':
        seek(Math.max(0, Math.min(duration, control.positionMs / 1000)));
        return;
      case 'skip-intro':
        transcriptActions.handleSkipIntro();
        return;
      case 'skip-outro':
        transcriptActions.handleSkipOutro();
        return;
      case 'toggle-mic':
        micActions.handleToggleMic();
        return;
      case 'select-mic':
        micActions.selectMic(control.deviceId);
        return;
      case 'toggle-monitoring':
        micActions.handleToggleMicMonitor();
        return;
      case 'select-theme':
        themeActions.selectTheme(control.key);
        return;
      case 'select-flavor':
        themeActions.selectFlavor(control.key);
        return;
    }
  });

  return (
    <div className="fixed inset-0 overflow-hidden bg-black" style={{ contain: 'strict' }}>
      <Background />
      {screen ? (
        <ScreenHud
          title={song.title}
          artist={song.artist}
          gapCountdownSec={config?.gap_countdown_sec ?? DEFAULT_GAP_COUNTDOWN_SEC}
        />
      ) : (
        <PlaybackHud
          title={song.title}
          artist={song.artist}
          config={config}
          position={hudPosition}
        />
      )}
      {!isPitchGuideTheme(theme) && (
        <PitchGraph series={mic.series} position={hudPosition} scale={pitchGraphScale} />
      )}
      <DuetLegend segments={segments} lyricsStyle={lyricsStyle} />
      <LyricsDisplay
        segments={segments}
        verticalPosition={lyricsVerticalPosition}
        horizontalPosition={lyricsHorizontalPosition}
        scale={lyricsScale}
        lyricsStyle={lyricsStyle}
        romanizationMode={lyricsRomanizationMode}
      />

      <StartOverlays song={song} started={started} countdown={countdown} queuedBy={queuedBy} />

      <PauseOverlay open={paused && !result.open} actions={actions} onCommand={runCommand} />

      <ResultDialog
        open={result.open}
        results={result.results}
        song={song}
        scores={result.scores}
        nextPending={result.nextPending}
        exitLabel={t(playbackExitLabelKey(status))}
        autoContinue={config?.auto_continue_queue === true}
        onAutoContinueChange={(next) => persistConfig({ auto_continue_queue: next })}
        onBack={result.onBack}
        onNext={result.onNext}
      />
    </div>
  );
}

export function PlaybackInner({
  song,
  config,
  queuePlayback,
  queuedBy,
  sessionPlayback,
  players,
}: PlaybackInnerProps) {
  return (
    <PlaybackProviders
      song={song}
      config={config}
      players={players}
      startCountdownSeconds={
        queuePlayback ? (config?.queue_countdown_sec ?? DEFAULT_QUEUE_COUNTDOWN_SEC) : 0
      }
    >
      <PlaybackLayout
        song={song}
        config={config}
        queuePlayback={queuePlayback}
        queuedBy={queuedBy}
        sessionPlayback={sessionPlayback}
        players={players}
      />
    </PlaybackProviders>
  );
}
