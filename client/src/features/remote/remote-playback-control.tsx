import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import {
  requestPlaybackControl,
  type PlaybackControl,
  type PlaybackProgress,
} from '@/bridge/playback-remote';
import { requestPlaybackCommand, requestQueuePlayback } from '@/bridge/playback-status';
import { QueuePlaybackButtons } from '@/features/playback-queue/components/queue-playback-buttons';
import { useClearPlaybackQueue } from '@/features/playback-queue/use-playback-queue';
import { MultiplayerSetupDialog } from '@/features/playback/components/dialogs/multiplayer-setup';
import { PlaybackActionButtons } from '@/features/playback/components/playback-action-buttons';
import { playbackActions } from '@/features/playback/lib/playback-actions';
import { usePlaybackStatus } from '@/features/remote/hooks/use-playback-status';
import { useRemotePlayback, useRemoteTransport } from '@/features/remote/hooks/use-remote-playback';
import { RemotePlaybackSettings } from '@/features/remote/remote-playback-settings';
import { RemoteTransportBar } from '@/features/remote/remote-transport-bar';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Separator } from '@/shared/components/ui/separator';

function RemoteSkipButtons({
  progress,
  disabled,
  onControl,
}: {
  progress: PlaybackProgress | undefined;
  disabled: boolean;
  onControl: (control: PlaybackControl) => void;
}) {
  const skipIntro = progress?.skipIntro === true;
  const skipOutro = progress?.skipOutro === true;

  if (!skipIntro && !skipOutro) {
    return null;
  }

  return (
    <>
      {skipIntro ? (
        <Button
          variant="outline"
          disabled={disabled}
          className="h-11 flex-1"
          onClick={() => onControl({ type: 'skip-intro' })}
        >
          {t('playback.playbackHud.skipIntro')}
        </Button>
      ) : null}
      {skipOutro ? (
        <Button
          variant="outline"
          disabled={disabled}
          className="h-11 flex-1"
          onClick={() => onControl({ type: 'skip-outro' })}
        >
          {t('playback.playbackHud.skipOutro')}
        </Button>
      ) : null}
    </>
  );
}

/**
 * Playback runs on the host, so these controls only send requests. The action
 * list is the shared one, the transport mirrors the host HUD, and the settings
 * panel edits the host's live playback state.
 */
export function RemotePlaybackControl({ entryCount }: { entryCount: number }) {
  const status = usePlaybackStatus();
  const { progress, options } = useRemotePlayback();
  const { mutate, isLoading } = useMutation({ mutationFn: requestPlaybackCommand });
  const { mutate: sendControl } = useMutation({ mutationFn: requestPlaybackControl });
  const { mutate: startQueue, isLoading: starting } = useMutation({
    mutationFn: requestQueuePlayback,
  });
  const { mutate: clear, isLoading: clearing } = useClearPlaybackQueue();
  const [multiplayerOpen, setMultiplayerOpen] = useState(false);
  const runControl = (control: PlaybackControl) => sendControl(control);
  const transport = useRemoteTransport(progress, (seconds) =>
    runControl({ type: 'seek', positionMs: Math.round(seconds * 1000) }),
  );

  if (status?.active !== true) {
    const disabled = starting || clearing || entryCount === 0 || status === undefined;
    return (
      <>
        <div className="flex gap-2">
          <QueuePlaybackButtons
            label={t('remote.queue.play')}
            large
            disabled={disabled}
            preparing={starting}
            entries={entryCount}
            clearing={clearing}
            onPlay={() => startQueue([])}
            onPlayMultiplayer={() => setMultiplayerOpen(true)}
            onClear={() => clear()}
          />
        </div>
        <MultiplayerSetupDialog
          open={multiplayerOpen}
          onOpenChange={setMultiplayerOpen}
          onStart={startQueue}
          queuePlayback
          remote
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {options === undefined || options.themeKey === '' ? null : (
        <>
          <RemotePlaybackSettings options={options} onControl={runControl} />
          <Separator className="bg-border/60" />
        </>
      )}

      <RemoteTransportBar transport={transport} />

      <Separator className="bg-border/60" />

      <PlaybackActionButtons
        actions={playbackActions(status)}
        onCommand={(command) => mutate(command)}
        open={false}
        disabled={isLoading}
        className="w-full"
        buttonClassName="h-11 flex-1"
        trailing={
          <RemoteSkipButtons progress={progress} disabled={isLoading} onControl={runControl} />
        }
      />
    </div>
  );
}
