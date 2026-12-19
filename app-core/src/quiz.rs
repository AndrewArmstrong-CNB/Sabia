//! Party quiz: the host plays each question, phones answer it. The server owns
//! the clock and the answers, so a phone only ever learns the right option once
//! the host reveals it.

use std::{collections::HashMap, sync::Mutex, time::Instant};

use rand::{
    Rng,
    seq::{IndexedRandom, SliceRandom},
};
use serde::{Deserialize, Serialize};

use crate::{Song, library_db, playback::load_transcript};

const OPTIONS: usize = 4;
const MAX_PLAYERS: usize = 32;
const MAX_NAME_CHARS: usize = 32;
const MAX_ROUNDS: u8 = 30;
const MIN_SECONDS: u8 = 8;
const MAX_SECONDS: u8 = 30;
/// A correct answer is worth this much, plus up to `SPEED_POINTS` more for the time left.
const BASE_POINTS: u32 = 500;
const SPEED_POINTS: u32 = 500;
/// Network latency allowance after the countdown ends.
const GRACE_MS: u64 = 500;
const SNIPPET_SECS: f64 = 15.0;
const MIN_LYRIC_WORDS: usize = 4;
const FIRST_DECADE: u16 = 1950;
const LAST_DECADE: u16 = 2020;
const ATTEMPTS_PER_ROUND: usize = 40;
const BLANK: &str = "_____";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuestionKind {
    /// A sample of the song plays and the phones name it.
    GuessSong,
    /// A lyric line without its last word.
    CompleteLyric,
    /// Who sings the song.
    Artist,
    /// The decade the song came out in.
    Decade,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuizSettings {
    pub kinds: Vec<QuestionKind>,
    pub rounds: u8,
    pub seconds: u8,
    /// First year of the only decade the songs may come from, such as 1990.
    #[serde(default)]
    pub decade: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum QuizPhase {
    Idle,
    Lobby,
    Question,
    Reveal,
    Finished,
}

struct Question {
    kind: QuestionKind,
    prompt: String,
    options: Vec<String>,
    correct: usize,
    /// The song to sample and where to start, for `GuessSong`.
    sample: Option<(String, f64)>,
}

struct Pick {
    choice: usize,
    points: u32,
}

struct Game {
    settings: QuizSettings,
    phase: QuizPhase,
    /// Name and total score; a question's points are added when it is revealed.
    players: Vec<(String, u32)>,
    questions: Vec<Question>,
    round: usize,
    asked_at: Option<Instant>,
    picks: HashMap<String, Pick>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerView {
    pub name: String,
    pub score: u32,
    pub answered: bool,
    /// Points the last question gave, shown once it is revealed.
    pub gained: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestionView {
    pub kind: QuestionKind,
    pub prompt: String,
    pub options: Vec<String>,
    /// Only once the host reveals the question.
    pub correct: Option<usize>,
    /// How many players chose each option, once revealed.
    pub picks: Option<Vec<u32>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuizView {
    pub phase: QuizPhase,
    pub players: Vec<PlayerView>,
    pub round: usize,
    pub rounds: usize,
    pub question: Option<QuestionView>,
    pub remaining_ms: u64,
    pub total_ms: u64,
}

/// Where the host should start playing a `GuessSong` question.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuizSample {
    pub file_hash: String,
    pub start_secs: f64,
    pub length_secs: f64,
}

#[derive(Default)]
pub struct Quiz {
    game: Mutex<Option<Game>>,
}

impl Game {
    fn total_ms(&self) -> u64 {
        u64::from(self.settings.seconds) * 1000
    }

    fn elapsed_ms(&self) -> u64 {
        self.asked_at.map_or(0, |at| {
            at.elapsed().as_millis().try_into().unwrap_or(u64::MAX)
        })
    }

    fn ask(&mut self) {
        self.phase = QuizPhase::Question;
        self.asked_at = Some(Instant::now());
        self.picks.clear();
    }

    fn view(&self) -> QuizView {
        let revealing = self.phase == QuizPhase::Reveal;
        let question = self
            .questions
            .get(self.round)
            .filter(|_| matches!(self.phase, QuizPhase::Question | QuizPhase::Reveal))
            .map(|question| QuestionView {
                kind: question.kind,
                prompt: question.prompt.clone(),
                options: question.options.clone(),
                correct: revealing.then_some(question.correct),
                picks: revealing.then(|| {
                    let mut counts = vec![0; question.options.len()];
                    for pick in self.picks.values() {
                        counts[pick.choice] += 1;
                    }
                    counts
                }),
            });
        let mut players: Vec<PlayerView> = self
            .players
            .iter()
            .map(|(name, score)| {
                let gained = self.picks.get(name).map_or(0, |pick| pick.points);
                PlayerView {
                    name: name.clone(),
                    score: *score,
                    answered: self.picks.contains_key(name),
                    gained: revealing.then_some(gained),
                }
            })
            .collect();
        players.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.name.cmp(&b.name)));

        QuizView {
            phase: self.phase,
            players,
            round: self.round,
            rounds: self.questions.len(),
            question,
            remaining_ms: if self.phase == QuizPhase::Question {
                self.total_ms().saturating_sub(self.elapsed_ms())
            } else {
                0
            },
            total_ms: self.total_ms(),
        }
    }
}

impl Quiz {
    fn with<R>(&self, f: impl FnOnce(&mut Option<Game>) -> Result<R, String>) -> Result<R, String> {
        let mut game = self
            .game
            .lock()
            .map_err(|_| "quiz lock poisoned".to_string())?;
        f(&mut game)
    }

    fn view_of(game: &Option<Game>) -> QuizView {
        game.as_ref().map_or_else(
            || QuizView {
                phase: QuizPhase::Idle,
                players: Vec::new(),
                round: 0,
                rounds: 0,
                question: None,
                remaining_ms: 0,
                total_ms: 0,
            },
            Game::view,
        )
    }

    pub fn view(&self) -> Result<QuizView, String> {
        self.with(|game| Ok(Self::view_of(game)))
    }

    /// Opens a lobby for phones to join, replacing any game in progress.
    pub fn open(&self, settings: QuizSettings) -> Result<QuizView, String> {
        let settings = checked(settings)?;
        self.with(|game| {
            *game = Some(Game {
                settings,
                phase: QuizPhase::Lobby,
                players: Vec::new(),
                questions: Vec::new(),
                round: 0,
                asked_at: None,
                picks: HashMap::new(),
            });
            Ok(Self::view_of(game))
        })
    }

    pub fn join(&self, name: &str) -> Result<QuizView, String> {
        let name: String = name.trim().chars().take(MAX_NAME_CHARS).collect();
        if name.is_empty() {
            return Err("a player needs a name".into());
        }
        self.with(|game| {
            let current = game.as_mut().ok_or("no quiz is open")?;
            let known = current
                .players
                .iter()
                .any(|(known, _)| known.to_lowercase() == name.to_lowercase());
            if !known {
                if current.players.len() >= MAX_PLAYERS {
                    return Err("the quiz is full".into());
                }
                current.players.push((name, 0));
            }
            Ok(Self::view_of(game))
        })
    }

    /// Builds the questions and asks the first one.
    pub fn start(&self) -> Result<QuizView, String> {
        let settings = self.with(|game| match game {
            Some(game) if game.phase == QuizPhase::Lobby && !game.players.is_empty() => {
                Ok(game.settings.clone())
            }
            Some(game) if game.phase == QuizPhase::Lobby => Err("no one has joined yet".into()),
            _ => Err("the quiz is not in the lobby".into()),
        })?;
        // Reading the library and lyrics is slow, so the lock is not held for it.
        let questions = build_questions(&settings)?;
        self.with(|game| {
            let current = game.as_mut().ok_or("no quiz is open")?;
            if current.phase != QuizPhase::Lobby {
                return Err("the quiz is not in the lobby".into());
            }
            current.questions = questions;
            current.round = 0;
            current.ask();
            Ok(Self::view_of(game))
        })
    }

    pub fn answer(&self, name: &str, choice: usize) -> Result<QuizView, String> {
        self.with(|game| {
            let current = game.as_mut().ok_or("no quiz is open")?;
            if current.phase != QuizPhase::Question
                || current.elapsed_ms() > current.total_ms() + GRACE_MS
            {
                return Err("this question is closed".into());
            }
            let wanted = name.trim().to_lowercase();
            let player = current
                .players
                .iter()
                .map(|(known, _)| known.clone())
                .find(|known| known.to_lowercase() == wanted)
                .ok_or("join the quiz first")?;
            let question = &current.questions[current.round];
            if choice >= question.options.len() {
                return Err("that option does not exist".into());
            }
            if !current.picks.contains_key(&player) {
                let left = current.total_ms().saturating_sub(current.elapsed_ms());
                let points = if choice == question.correct {
                    BASE_POINTS + (u64::from(SPEED_POINTS) * left / current.total_ms()) as u32
                } else {
                    0
                };
                current.picks.insert(player, Pick { choice, points });
            }
            Ok(Self::view_of(game))
        })
    }

    /// Closes the question: the right option and the points become public.
    pub fn reveal(&self) -> Result<QuizView, String> {
        self.with(|game| {
            let current = game.as_mut().ok_or("no quiz is open")?;
            if current.phase == QuizPhase::Question {
                for (name, score) in &mut current.players {
                    *score += current.picks.get(name).map_or(0, |pick| pick.points);
                }
                current.phase = QuizPhase::Reveal;
            }
            Ok(Self::view_of(game))
        })
    }

    /// Moves on to the next question, or finishes after the last one.
    pub fn next(&self) -> Result<QuizView, String> {
        self.with(|game| {
            let current = game.as_mut().ok_or("no quiz is open")?;
            if current.phase == QuizPhase::Reveal {
                if current.round + 1 < current.questions.len() {
                    current.round += 1;
                    current.ask();
                } else {
                    current.phase = QuizPhase::Finished;
                }
            }
            Ok(Self::view_of(game))
        })
    }

    pub fn close(&self) -> Result<QuizView, String> {
        self.with(|game| {
            *game = None;
            Ok(Self::view_of(game))
        })
    }

    /// The song to sample for the question on screen, when it is a guessing one.
    pub fn sample(&self) -> Result<Option<QuizSample>, String> {
        self.with(|game| {
            Ok(game
                .as_ref()
                .filter(|game| matches!(game.phase, QuizPhase::Question | QuizPhase::Reveal))
                .and_then(|game| game.questions.get(game.round))
                .and_then(|question| question.sample.clone())
                .map(|(file_hash, start_secs)| QuizSample {
                    file_hash,
                    start_secs,
                    length_secs: SNIPPET_SECS,
                }))
        })
    }
}

fn checked(mut settings: QuizSettings) -> Result<QuizSettings, String> {
    let mut seen = Vec::new();
    settings.kinds.retain(|kind| {
        let fresh = !seen.contains(kind);
        seen.push(*kind);
        fresh
    });
    if settings.kinds.is_empty() {
        return Err("choose at least one kind of question".into());
    }
    if settings.rounds == 0 || settings.rounds > MAX_ROUNDS {
        return Err(format!("rounds must be between 1 and {MAX_ROUNDS}"));
    }
    if !(MIN_SECONDS..=MAX_SECONDS).contains(&settings.seconds) {
        return Err(format!(
            "seconds must be between {MIN_SECONDS} and {MAX_SECONDS}"
        ));
    }
    if settings
        .decade
        .is_some_and(|decade| decade % 10 != 0 || !(FIRST_DECADE..=LAST_DECADE).contains(&decade))
    {
        return Err("unknown decade".into());
    }
    Ok(settings)
}

fn build_questions(settings: &QuizSettings) -> Result<Vec<Question>, String> {
    let pool: Vec<Song> = library_db::load_all_songs()
        .map_err(|error| error.to_string())?
        .into_iter()
        .filter(|song| song.is_analyzed && !song.title.trim().is_empty())
        .filter(|song| {
            settings
                .decade
                .is_none_or(|decade| song.year.is_some_and(|year| year / 10 * 10 == decade))
        })
        .collect();

    let rounds = usize::from(settings.rounds);
    let mut rng = rand::rng();
    let mut questions: Vec<Question> = Vec::new();
    let mut used: Vec<&str> = Vec::new();
    for _ in 0..rounds * ATTEMPTS_PER_ROUND {
        if questions.len() == rounds {
            break;
        }
        let (Some(song), Some(kind)) = (pool.choose(&mut rng), settings.kinds.choose(&mut rng))
        else {
            break;
        };
        // A song repeats only once every song has been asked.
        if used.contains(&song.file_hash.as_str()) && used.len() < pool.len() {
            continue;
        }
        if let Some(question) = make_question(*kind, song, &pool, &mut rng) {
            used.push(&song.file_hash);
            questions.push(question);
        }
    }

    if questions.is_empty() {
        return Err("the library has too few songs for these questions".into());
    }
    Ok(questions)
}

fn label(song: &Song) -> String {
    format!("{} — {}", song.title, song.artist)
}

fn artist_unknown(song: &Song) -> bool {
    song.artist.trim().is_empty() || song.artist == "Unknown Artist"
}

fn make_question(
    kind: QuestionKind,
    song: &Song,
    pool: &[Song],
    rng: &mut impl Rng,
) -> Option<Question> {
    match kind {
        QuestionKind::GuessSong => {
            let wrong = distinct(pool.iter().map(label), &label(song), rng)?;
            let start = (song.duration_secs * 0.3).min(song.duration_secs - SNIPPET_SECS);
            let sample = Some((song.file_hash.clone(), start.max(0.0)));
            Some(finish(kind, String::new(), label(song), wrong, sample, rng))
        }
        QuestionKind::Artist => {
            if artist_unknown(song) {
                return None;
            }
            let artists = pool
                .iter()
                .filter(|other| !artist_unknown(other))
                .map(|other| other.artist.clone());
            let wrong = distinct(artists, &song.artist, rng)?;
            Some(finish(
                kind,
                song.title.clone(),
                song.artist.clone(),
                wrong,
                None,
                rng,
            ))
        }
        QuestionKind::Decade => {
            let decade = song.year? / 10 * 10;
            if !(FIRST_DECADE..=LAST_DECADE).contains(&decade) {
                return None;
            }
            let others: Vec<String> = (FIRST_DECADE..=LAST_DECADE)
                .step_by(10)
                .filter(|other| *other != decade)
                .map(|other| other.to_string())
                .collect();
            let wrong = others.choose_multiple(rng, OPTIONS - 1).cloned().collect();
            Some(finish(
                kind,
                label(song),
                decade.to_string(),
                wrong,
                None,
                rng,
            ))
        }
        QuestionKind::CompleteLyric => complete_lyric(song, rng),
    }
}

/// Three values from `values` that differ from `right`, ignoring case.
fn distinct(
    values: impl Iterator<Item = String>,
    right: &str,
    rng: &mut impl Rng,
) -> Option<Vec<String>> {
    let mut seen = vec![right.to_lowercase()];
    let mut unique: Vec<String> = Vec::new();
    for value in values {
        let lower = value.to_lowercase();
        if !seen.contains(&lower) {
            seen.push(lower);
            unique.push(value);
        }
    }
    (unique.len() >= OPTIONS - 1)
        .then(|| unique.choose_multiple(rng, OPTIONS - 1).cloned().collect())
}

fn finish(
    kind: QuestionKind,
    prompt: String,
    right: String,
    wrong: Vec<String>,
    sample: Option<(String, f64)>,
    rng: &mut impl Rng,
) -> Question {
    let mut options = vec![right];
    options.extend(wrong);
    let mut order: Vec<usize> = (0..options.len()).collect();
    order.shuffle(rng);
    let correct = order.iter().position(|index| *index == 0).unwrap_or(0);
    let options = order
        .into_iter()
        .map(|index| options[index].clone())
        .collect();
    Question {
        kind,
        prompt,
        options,
        correct,
        sample,
    }
}

fn last_word(line: &str) -> Option<&str> {
    let word = line
        .split_whitespace()
        .last()?
        .trim_matches(|c: char| !c.is_alphanumeric());
    (word.chars().count() >= 2).then_some(word)
}

/// A line of the song's own lyrics without its last word; the wrong options are
/// the last words of its other lines.
fn complete_lyric(song: &Song, rng: &mut impl Rng) -> Option<Question> {
    let transcript = load_transcript(&song.file_hash).ok()?;
    let lines: Vec<&str> = transcript
        .get("segments")?
        .as_array()?
        .iter()
        .filter_map(|segment| segment.get("text")?.as_str())
        .map(str::trim)
        .collect();
    let candidates: Vec<&str> = lines
        .iter()
        .copied()
        .filter(|line| line.split_whitespace().count() >= MIN_LYRIC_WORDS)
        .filter(|line| last_word(line).is_some())
        .collect();
    let line = *candidates.choose(rng)?;
    let word = last_word(line)?;
    let others = lines
        .iter()
        .filter_map(|other| last_word(other))
        .map(str::to_string);
    let wrong = distinct(others, word, rng)?;
    let at = line.rfind(word)?;
    let prompt = format!("{}{BLANK}{}", &line[..at], &line[at + word.len()..]);
    Some(finish(
        QuestionKind::CompleteLyric,
        prompt,
        word.to_string(),
        wrong,
        None,
        rng,
    ))
}
