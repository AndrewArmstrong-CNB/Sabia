import type { QuizView } from '@/bridge/quiz';
import { t } from '@/i18n';
import { cn } from '@/shared/utils/cn';

type QuizScoresProps = {
  players: QuizView['players'];
  /** The name to highlight, on a phone. */
  me?: string;
  className?: string;
};

/** Players by score, with what the last question gave once it is revealed. */
export const QuizScores = ({ players, me, className }: QuizScoresProps) => (
  <ol className={cn('flex flex-col gap-2', className)}>
    {players.map((player, index) => (
      <li
        key={player.name}
        className={cn(
          'flex items-center gap-3 rounded-xl bg-card px-4 py-2.5 text-lg',
          player.name.toLowerCase() === me?.toLowerCase() && 'ring-2 ring-primary',
        )}
      >
        <span className="w-6 text-center font-semibold text-muted-foreground">{index + 1}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{player.name}</span>
        {player.gained !== null && player.gained > 0 ? (
          <span className="text-sm text-green-500">
            {t('quiz.points', { value: String(player.gained) })}
          </span>
        ) : null}
        <span className="font-semibold tabular-nums">{player.score}</span>
      </li>
    ))}
  </ol>
);
