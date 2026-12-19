import { useState } from 'react';

import { QUESTION_KINDS, type QuestionKind, type QuizSettings } from '@/bridge/quiz';
import { KIND_LABELS } from '@/features/quiz/quiz-labels';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Checkbox } from '@/shared/components/ui/checkbox';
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

/** What the host picks before the lobby opens. */
export const QuizSetup = ({ onOpen, busy }: QuizSetupProps) => {
  const [kinds, setKinds] = useState<QuestionKind[]>([...QUESTION_KINDS]);
  const [rounds, setRounds] = useState(10);
  const [seconds, setSeconds] = useState(15);
  const [decade, setDecade] = useState<number | null>(null);

  const toggle = (kind: QuestionKind, on: boolean) =>
    setKinds((current) => (on ? [...current, kind] : current.filter((item) => item !== kind)));

  return (
    <form
      className="flex w-full max-w-md flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        onOpen({ kinds, rounds, seconds, decade });
      }}
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">{t('quiz.setup.kinds')}</legend>
        {QUESTION_KINDS.map((kind) => (
          <Label key={kind} className="gap-3 text-base">
            <Checkbox
              checked={kinds.includes(kind)}
              onCheckedChange={(checked) => toggle(kind, checked === true)}
            />
            {KIND_LABELS[kind]()}
          </Label>
        ))}
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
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

      <Label className="flex-col items-start gap-1.5">
        {t('quiz.setup.decade')}
        <select
          className={SELECT_CLASS}
          value={decade ?? ''}
          onChange={(event) =>
            setDecade(event.target.value === '' ? null : Number(event.target.value))
          }
        >
          <option value="">{t('quiz.setup.anyDecade')}</option>
          {DECADES.map((value) => (
            <option key={value} value={value}>
              {t('quiz.decade', { value: String(value) })}
            </option>
          ))}
        </select>
      </Label>

      <Button type="submit" size="lg" disabled={busy || kinds.length === 0}>
        {t('quiz.setup.open')}
      </Button>
    </form>
  );
};
