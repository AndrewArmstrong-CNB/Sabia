import { z } from 'zod';

import { invoke, listen, type UnlistenFn } from './runtime';

export const QUESTION_KINDS = [
  'guess_song',
  'complete_lyric',
  'artist',
  'album',
  'decade',
] as const;

export type QuestionKind = (typeof QUESTION_KINDS)[number];

const quizViewSchema = z.object({
  phase: z.enum(['idle', 'lobby', 'question', 'reveal', 'finished']),
  players: z.array(
    z.object({
      name: z.string(),
      score: z.number(),
      answered: z.boolean(),
      gained: z.number().nullable(),
    }),
  ),
  round: z.number(),
  rounds: z.number(),
  question: z
    .object({
      kind: z.enum(QUESTION_KINDS),
      prompt: z.string(),
      options: z.array(z.string()),
      correct: z.number().nullable(),
      picks: z.array(z.number()).nullable(),
    })
    .nullable(),
  remainingMs: z.number(),
  totalMs: z.number(),
});

export type QuizView = z.infer<typeof quizViewSchema>;

export type QuizSettings = {
  kinds: QuestionKind[];
  rounds: number;
  seconds: number;
  /** First year of the only decade the songs may come from, such as 1990. */
  decade: number | null;
};

const quizSampleSchema = z
  .object({
    fileHash: z.string(),
    startSecs: z.number(),
    pauseSecs: z.number(),
    resumeUntilSecs: z.number().nullable(),
  })
  .nullable();

export type QuizSample = NonNullable<z.infer<typeof quizSampleSchema>>;

const view = async (command: string, args?: Record<string, unknown>): Promise<QuizView> =>
  quizViewSchema.parse(await invoke(command, args));

export const loadQuiz = async (): Promise<QuizView> => await view('load_quiz');

export const loadQuizSample = async (): Promise<QuizSample | null> =>
  quizSampleSchema.parse(await invoke('load_quiz_sample'));

export const openQuiz = async (settings: QuizSettings): Promise<QuizView> =>
  await view('open_quiz', settings);

export const joinQuiz = async (name: string): Promise<QuizView> =>
  await view('join_quiz', { name });

export const startQuiz = async (): Promise<QuizView> => await view('start_quiz');

export const answerQuiz = async (name: string, choice: number): Promise<QuizView> =>
  await view('answer_quiz', { name, choice });

export const revealQuiz = async (): Promise<QuizView> => await view('reveal_quiz');

export const nextQuiz = async (): Promise<QuizView> => await view('next_quiz');

export const closeQuiz = async (): Promise<QuizView> => await view('close_quiz');

export const onQuizChanged = async (callback: (quiz: QuizView) => void): Promise<UnlistenFn> =>
  await listen<unknown>('quiz-changed', ({ payload }) => callback(quizViewSchema.parse(payload)));
