import { MonitorIcon, TvIcon } from 'lucide-react';

import {
  useActiveTv,
  useSelectTvSession,
  useTvSessions,
} from '@/features/tv-sessions/use-tv-sessions';
import { t } from '@/i18n';
import { cn } from '@/shared/utils/cn';

type RowProps = {
  icon: typeof TvIcon;
  title: string;
  detail?: string;
  selected: boolean;
  onSelect: () => void;
};

function SessionRow({ icon: Icon, title, detail, selected, onSelect }: RowProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none',
        selected && 'border-primary bg-accent',
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        {detail !== undefined && (
          <span className="block truncate text-xs text-muted-foreground">{detail}</span>
        )}
      </span>
    </button>
  );
}

/** Lists the open Apple TV sessions and picks the one the queue and controls act on. */
export function TvSessionPicker() {
  const sessions = useTvSessions();
  const active = useActiveTv();
  const select = useSelectTvSession();

  if (sessions.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-2 border-b p-3" aria-label={t('tv.sessions.title')}>
      <h3 className="text-xs font-semibold text-muted-foreground uppercase">
        {t('tv.sessions.title')}
      </h3>
      <SessionRow
        icon={MonitorIcon}
        title={t('tv.sessions.thisComputer')}
        selected={active === null}
        onSelect={() => select(null)}
      />
      {sessions.map((tv) => (
        <SessionRow
          key={tv.id}
          icon={TvIcon}
          title={tv.name}
          detail={
            tv.nowPlaying === null || tv.nowPlaying === undefined
              ? t('tv.sessions.idle')
              : t('tv.sessions.playing', { value1: tv.nowPlaying })
          }
          selected={active === tv.id}
          onSelect={() => select(tv.id)}
        />
      ))}
    </section>
  );
}
