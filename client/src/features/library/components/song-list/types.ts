import type { Song } from '@/types/Song';

export type SongItemProps = {
  song: Song;
  index: number;
  isFocused: boolean;
  isSelected: boolean;
  onSelect: (song: Song) => void;
};

export type SongListActions = {
  addingToQueue: boolean;
  onAddToQueue: (song: Song, position: 'top' | 'bottom') => void;
  onPlay: (song: Song) => void;
  onPlayMultiplayer: (song: Song) => void;
};
