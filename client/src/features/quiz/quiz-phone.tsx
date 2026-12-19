import { useState } from 'react';
import { toast } from 'sonner';

import { answerQuiz, joinQuiz, type QuestionKind, type QuizView } from '@/bridge/quiz';
import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { KIND_LABELS, OPTION_COLORS, optionLabel } from '@/features/quiz/quiz-labels';
import { QuizScores } from '@/features/quiz/quiz-scores';
import { useQuiz } from '@/features/quiz/use-quiz';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Progress } from '@/shared/components/ui/progress';
import { cn } from '@/shared/utils/cn';

const failed = (error: unknown) =>
  toast.error(t('quiz.error', { error: error instanceof Error ? error.message : String(error) }));

const isMe = (name: string, me: string) => name.toLowerCase() === me.toLowerCase();

const Lobby = ({ quiz, me }: { quiz: QuizView; me: string | undefined }) => {
  const joined = me !== undefined && quiz.players.some((player) => isMe(player.name, me));

  return (
    <div className="flex flex-1 flex-col gap-4">
      {me === undefined ? (
        <p className="text-muted-foreground">{t('quiz.phone.needProfile')}</p>
      ) : null}
      {me !== undefined && joined ? (
        <p className="text-muted-foreground">{t('quiz.phone.waiting')}</p>
      ) : null}
      {me !== undefined && !joined ? (
        <Button
          size="lg"
          onClick={() => {
            joinQuiz(me).catch(failed);
          }}
        >
          {t('quiz.phone.join')}
        </Button>
      ) : null}
      <QuizScores players={quiz.players} me={me} />
    </div>
  );
};

const Result = ({ gained }: { gained: number | null }) => (
  <p className="text-center text-xl font-semibold">
    {gained !== null && gained > 0
      ? t('quiz.phone.correct', { value: String(gained) })
      : t('quiz.phone.wrong')}
  </p>
);

const Footer = ({
  revealed,
  sent,
  gained,
  joined,
}: {
  revealed: boolean;
  sent: boolean;
  gained: number | null;
  joined: boolean;
}) => {
  if (revealed) {
    return joined ? <Result gained={gained} /> : null;
  }

  return sent ? <p className="text-center text-muted-foreground">{t('quiz.phone.sent')}</p> : null;
};

const Options = ({
  question,
  revealed,
  pick,
  disabled,
  onAnswer,
}: {
  question: NonNullable<QuizView['question']>;
  revealed: boolean;
  pick: number | null;
  disabled: boolean;
  onAnswer: (option: number) => void;
}) => (
  <div className="grid flex-1 grid-cols-2 gap-3">
    {question.options.map((option, index) => (
      <button
        key={option}
        type="button"
        disabled={disabled}
        onClick={() => onAnswer(index)}
        className={cn(
          'rounded-2xl p-3 text-lg font-semibold break-words transition-opacity',
          OPTION_COLORS[index],
          (revealed ? question.correct !== index : pick !== null && pick !== index) && 'opacity-30',
        )}
      >
        {optionLabel(question.kind, option)}
      </button>
    ))}
  </div>
);

/** The option this phone chose for the question on screen, and the way to choose one. */
const useChoice = (quiz: QuizView, me: string) => {
  const [chosen, setChosen] = useState<{ round: number; option: number } | null>(null);
  const answer = (option: number) => {
    setChosen({ round: quiz.round, option });
    answerQuiz(me, option).catch(failed);
  };

  const pick = chosen?.round === quiz.round ? chosen.option : null;
  const mine = quiz.players.find((player) => isMe(player.name, me));

  return { pick, answer, mine, sent: pick !== null || (mine?.answered ?? false) };
};

const Header = ({ quiz, kind }: { quiz: QuizView; kind: QuestionKind }) => (
  <div className="flex justify-between text-sm text-muted-foreground">
    <span>{t('quiz.round', { value1: String(quiz.round + 1), value2: String(quiz.rounds) })}</span>
    <span>{KIND_LABELS[kind]()}</span>
  </div>
);

const Answers = ({
  quiz,
  remainingMs,
  me,
}: {
  quiz: QuizView;
  remainingMs: number;
  me: string;
}) => {
  const { question } = quiz;
  const { pick, answer, mine, sent } = useChoice(quiz, me);
  if (question === null) {
    return null;
  }
  const revealed = quiz.phase === 'reveal';

  return (
    <div className="flex flex-1 flex-col gap-4">
      <Header quiz={quiz} kind={question.kind} />
      <Progress value={revealed ? 0 : remainingMs} max={quiz.totalMs} className="h-2" />
      <p className="min-h-16 text-center text-2xl font-bold">
        {question.prompt === '' ? '♪' : question.prompt}
      </p>
      {mine === undefined ? (
        <p className="text-center text-muted-foreground">{t('quiz.phone.late')}</p>
      ) : (
        <Options
          question={question}
          revealed={revealed}
          pick={pick}
          disabled={revealed || sent}
          onAnswer={answer}
        />
      )}
      <Footer
        revealed={revealed}
        sent={sent}
        gained={mine?.gained ?? null}
        joined={mine !== undefined}
      />
    </div>
  );
};

const Finished = ({
  quiz,
  me,
  onLeave,
}: {
  quiz: QuizView;
  me: string | undefined;
  onLeave: () => void;
}) => (
  <div className="flex flex-1 flex-col gap-4">
    <h2 className="text-center text-2xl font-bold">{t('quiz.finished')}</h2>
    <QuizScores players={quiz.players} me={me} />
    <Button variant="outline" onClick={onLeave}>
      {t('quiz.phone.leave')}
    </Button>
  </div>
);

const Body = ({
  quiz,
  remainingMs,
  me,
  onLeave,
}: {
  quiz: QuizView;
  remainingMs: number;
  me: string | undefined;
  onLeave: () => void;
}) => {
  if (quiz.phase === 'lobby') {
    return <Lobby quiz={quiz} me={me} />;
  }
  if (quiz.phase === 'finished') {
    return <Finished quiz={quiz} me={me} onLeave={onLeave} />;
  }
  if (me === undefined) {
    return <p className="text-muted-foreground">{t('quiz.phone.needProfile')}</p>;
  }

  return <Answers quiz={quiz} remainingMs={remainingMs} me={me} />;
};

/**
 * Covers the phone while a quiz is on: join in the lobby, answer by colour,
 * see the scores. The phone only sends answers; the host screen runs the quiz.
 */
export const QuizPhone = () => {
  const { quiz, remainingMs } = useQuiz();
  const me = useCurrentProfile();
  const [left, setLeft] = useState(false);
  const phase = quiz?.phase;
  const [seenPhase, setSeenPhase] = useState(phase);

  // A finished quiz can be dismissed; the next one, in the lobby, brings it back.
  if (phase !== seenPhase) {
    setSeenPhase(phase);
    if (phase === 'lobby') {
      setLeft(false);
    }
  }

  if (quiz === undefined || quiz.phase === 'idle' || (left && quiz.phase === 'finished')) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col gap-4 bg-background p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <h1 className="text-2xl font-bold">{t('quiz.title')}</h1>
      <Body quiz={quiz} remainingMs={remainingMs} me={me} onLeave={() => setLeft(true)} />
    </div>
  );
};
