import type { LibraryMenuFilters } from '@/types/LibraryMenuFilters';
import type { ShiftDone } from '@/types/ShiftDone';
import type { SongTarget } from '@/types/SongTarget';

import { invoke, listen } from './runtime';

export const songsByHashes = (hashes: string[]): SongTarget => ({ kind: 'hashes', hashes });
export const songsByFilter = (filters: LibraryMenuFilters): SongTarget => ({
  kind: 'filter',
  filters,
});

export const refreshMetadata = async (target: SongTarget): Promise<number> => {
  return await invoke<number>('refresh_metadata', { target });
};

export const shiftTempo = async (fileHash: string, tempo: number): Promise<void> => {
  return await invoke<void>('shift_tempo', { fileHash, tempo });
};

export const shiftKey = async (
  fileHash: string,
  key: string,
  pitchRatio: number,
  keyOffset: number,
): Promise<void> => {
  return await invoke<void>('shift_key', { fileHash, key, pitchRatio, keyOffset });
};

export const onShiftKeyDone = async (cb: (payload: ShiftDone) => void): Promise<() => void> => {
  return await listen<ShiftDone>('shift-key-done', ({ payload }) => cb(payload));
};

export const onShiftTempoDone = async (cb: (payload: ShiftDone) => void): Promise<() => void> => {
  return await listen<ShiftDone>('shift-tempo-done', ({ payload }) => cb(payload));
};
