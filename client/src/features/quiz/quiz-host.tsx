import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import { closeQuiz, nextQuiz, openQuiz, revealQuiz, startQuiz, type QuizView } from '@/bridge/quiz';
import { KIND_LABELS, OPTION_COLORS, optionLabel } from '@/features/quiz/quiz-labels';
import { QuizScores } from '@/features/quiz/quiz-scores';
import { QuizSetup } from '@/features/quiz/quiz-setup';
import { useQuiz } from '@/features/quiz/use-quiz';
import { useQuizSample, type SampleTarget } from '@/features/quiz/use-quiz-sample';
import { RemoteQr } from '@/features/remote/remote-control-dialog';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Progress } from '@/shared/components/ui/progress';
import { cn } from '@/shared/utils/cn';

const Lobby = ({ quiz, busy, onStart }: { quiz: QuizView; busy: boolean; onStart: () => void }) => (
  <div className="flex w-full max-w-3xl flex-col items-center gap-6 md:flex-row md:items-start">
    <div className="flex flex-col items-center gap-3">
      <p className="text-lg font-medium">{t('quiz.lobby.scan')}</p>
      <RemoteQr />
    </div>
    <div className="flex w-full flex-1 flex-col gap-4">
      {quiz.players.length === 0 ? (
        <p className="text-muted-foreground">{t('quiz.lobby.waiting')}</p>
      ) : (
        <QuizScores players={quiz.players} />
      )}
      <Button size="lg" disabled={busy || quiz.players.length === 0} onClick={onStart}>
        {t('quiz.lobby.start')}
      </Button>
    </div>
  </div>
);

const Stage = ({
  quiz,
  remainingMs,
  busy,
  onNext,
}: {
  quiz: QuizView;
  remainingMs: number;
  busy: boolean;
  onNext: () => void;
}) => {
  const { question } = quiz;
  const revealed = quiz.phase === 'reveal';
  if (question === null) {
    return null;
  }
  const answered = quiz.players.filter((player) => player.answered).length;
  const last = quiz.round + 1 >= quiz.rounds;

  return (
    <div className="flex w-full max-w-5xl flex-col gap-6">
      <div className="flex items-center justify-between text-muted-foreground">
        <span>
          {t('quiz.round', { value1: String(quiz.round + 1), value2: String(quiz.rounds) })}
        </span>
        <span>{KIND_LABELS[question.kind]()}</span>
        <span>
          {t('quiz.answered', { value1: String(answered), value2: String(quiz.players.length) })}
        </span>
      </div>
      <Progress value={revealed ? 0 : remainingMs} max={quiz.totalMs} className="h-2" />
      <h2 className="min-h-24 text-center text-4xl font-bold">
        {question.prompt === '' ? '♪' : question.prompt}
      </h2>
      <div className="grid gap-3 md:grid-cols-2">
        {question.options.map((option, index) => (
          <div
            key={option}
            className={cn(
              'flex items-center justify-between gap-3 rounded-2xl px-6 py-5 text-2xl font-semibold',
              OPTION_COLORS[index],
              revealed && question.correct !== index && 'opacity-30',
            )}
          >
            <span>{optionLabel(question.kind, option)}</span>
            {question.picks === null ? null : <span>{question.picks[index]}</span>}
          </div>
        ))}
      </div>
      {revealed ? (
        <div className="flex flex-col gap-4">
          <QuizScores players={quiz.players} />
          <Button size="lg" disabled={busy} onClick={onNext}>
            {last ? t('quiz.results') : t('quiz.next')}
          </Button>
        </div>
      ) : null}
    </div>
  );
};

const sampleTarget = (quiz: QuizView): SampleTarget | null => {
  const withMusic =
    quiz.question?.kind === 'guess_song' || quiz.question?.kind === 'complete_lyric';
  if (!withMusic || (quiz.phase !== 'question' && quiz.phase !== 'reveal')) {
    return null;
  }

  return { round: quiz.round, phase: quiz.phase };
};

/** The host is the quiz's clock: it closes the question when time or answers run out. */
const useAutoReveal = (quiz: QuizView | undefined, remainingMs: number) => {
  const phase = quiz?.phase;
  const everyoneAnswered =
    quiz !== undefined &&
    quiz.players.length > 0 &&
    quiz.players.every((player) => player.answered);
  const timeIsUp = remainingMs === 0;

  useEffect(() => {
    if (phase === 'question' && (timeIsUp || everyoneAnswered)) {
      void revealQuiz().catch(() => undefined);
    }
  }, [phase, timeIsUp, everyoneAnswered]);
};

const useRun = () => {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(
        t('quiz.error', { error: error instanceof Error ? error.message : String(error) }),
      );
    } finally {
      setBusy(false);
    }
  };

  return { busy, run };
};

const Body = ({
  quiz,
  remainingMs,
  busy,
  run,
}: {
  quiz: QuizView;
  remainingMs: number;
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) => {
  if (quiz.phase === 'idle') {
    return <QuizSetup busy={busy} onOpen={(settings) => void run(() => openQuiz(settings))} />;
  }
  if (quiz.phase === 'lobby') {
    return <Lobby quiz={quiz} busy={busy} onStart={() => void run(startQuiz)} />;
  }
  if (quiz.phase === 'finished') {
    return (
      <div className="flex w-full max-w-xl flex-col gap-4">
        <h2 className="text-center text-3xl font-bold">{t('quiz.finished')}</h2>
        <QuizScores players={quiz.players} />
        <Button size="lg" onClick={() => void run(closeQuiz)}>
          {t('quiz.playAgain')}
        </Button>
      </div>
    );
  }

  return (
    <Stage quiz={quiz} remainingMs={remainingMs} busy={busy} onNext={() => void run(nextQuiz)} />
  );
};

/** Host screen of the quiz: it plays the questions, the phones answer. */
export const QuizHost = () => {
  const navigate = useNavigate();
  const { quiz, remainingMs } = useQuiz();
  const { busy, run } = useRun();

  useAutoReveal(quiz, remainingMs);
  useQuizSample(quiz === undefined ? null : sampleTarget(quiz));

  const leave = () => {
    void closeQuiz().catch(() => undefined);
    void navigate('/');
  };

  return (
    <div className="flex min-h-dvh flex-col items-center gap-6 p-6">
      <div className="flex w-full max-w-5xl items-center justify-between">
        <h1 className="text-2xl font-bold">{t('quiz.title')}</h1>
        <Button variant="outline" onClick={leave}>
          {t('quiz.end')}
        </Button>
      </div>

      {quiz === undefined ? null : (
        <Body quiz={quiz} remainingMs={remainingMs} busy={busy} run={run} />
      )}
    </div>
  );
};
