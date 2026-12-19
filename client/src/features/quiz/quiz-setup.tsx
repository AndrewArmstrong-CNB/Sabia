import { CircleHelp, Headphones, Mic2, Shuffle, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { QuestionKind, QuizSettings } from '@/bridge/quiz';
import { MODE_KEYS, MODES, type QuizMode } from '@/features/quiz/quiz-labels';
import { t } from '@/i18n';
import { Label } from '@/shared/components/ui/label';

const ROUNDS = [5, 10, 15, 20, 30];
const SECONDS = [10, 15, 20, 30];
const DECADES = [1960, 1970, 1980, 1990, 2000, 2010, 2020];
const SELECT_CLASS =
  'h-9 w-full rounded-md border border-input bg-input/20 px-2 text-sm dark:bg-input/30';

type QuizSetupProps = {
  onOpen: (settings: QuizSettings) => void;
  busy: boolean;
};

const GRADIENTS = [
  'from-blue-600 to-indigo-900',
  'from-fuchsia-500 to-purple-900',
  'from-amber-400 to-red-600',
  'from-emerald-400 to-teal-800',
  'from-sky-400 to-blue-700',
  'from-pink-400 to-rose-700',
  'from-lime-400 to-green-800',
] as const;

const MODE_ICONS: Record<QuizMode, LucideIcon> = {
  lyrics: Mic2,
  listen: Headphones,
  trivia: CircleHelp,
  mix: Shuffle,
};

type QuizCardProps = {
  gradient: string;
  cover: ReactNode;
  title: string;
  disabled: boolean;
  onClick: () => void;
};

/** A square cover with a QUIZ tag and the game's name below. */
const QuizCard = ({ gradient, cover, title, disabled, onClick }: QuizCardProps) => (
  <button
    type="button"
    className="group flex flex-col gap-2 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
    disabled={disabled}
    onClick={onClick}
  >
    <span
      className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br text-white transition-transform group-hover:scale-[1.02] ${gradient}`}
    >
      <span className="absolute top-0 rounded-b-md bg-background px-2 py-0.5 text-xs font-bold tracking-wider text-foreground">
        {t('quiz.title').toUpperCase()}
      </span>
      {cover}
    </span>
    <span className="text-sm font-medium">{title}</span>
  </button>
);

/** What the host picks: a card opens the lobby with that game. */
export const QuizSetup = ({ onOpen, busy }: QuizSetupProps) => {
  const [rounds, setRounds] = useState(10);
  const [seconds, setSeconds] = useState(15);

  const open = (kinds: QuestionKind[], decade: number | null) =>
    onOpen({ kinds, rounds, seconds, decade });

  return (
    <div className="flex w-full max-w-3xl flex-col gap-6">
      <div className="grid max-w-md grid-cols-2 gap-3">
        <Label className="flex-col items-start gap-1.5">
          {t('quiz.setup.rounds')}
          <select
            className={SELECT_CLASS}
            value={rounds}
            onChange={(event) => setRounds(Number(event.target.value))}
          >
            {ROUNDS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </Label>
        <Label className="flex-col items-start gap-1.5">
          {t('quiz.setup.seconds')}
          <select
            className={SELECT_CLASS}
            value={seconds}
            onChange={(event) => setSeconds(Number(event.target.value))}
          >
            {SECONDS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </Label>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">{t('quiz.setup.mode')}</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {MODE_KEYS.map((key, index) => {
            const Icon = MODE_ICONS[key];
            return (
              <QuizCard
                key={key}
                gradient={GRADIENTS[index]}
                cover={<Icon className="size-1/3" aria-hidden />}
                title={MODES[key].label()}
                disabled={busy}
                onClick={() => open(MODES[key].kinds, null)}
              />
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">{t('quiz.setup.decade')}</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {DECADES.map((value, index) => (
            <QuizCard
              key={value}
              gradient={GRADIENTS[(index + 3) % GRADIENTS.length]}
              cover={
                <span className="text-4xl font-black">
                  {t('quiz.decade', { value: String(value) })}
                </span>
              }
              title={t('quiz.kind.guessSong')}
              disabled={busy}
              onClick={() => open(['guess_song'], value)}
            />
          ))}
        </div>
      </section>
    </div>
  );
};
