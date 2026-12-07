import { memo, type KeyboardEvent } from 'react';

import { t } from '@/i18n';
import { Checkbox } from '@/shared/components/ui/checkbox';
import { cn } from '@/shared/utils/cn';

import { SONG_COLUMNS } from '../song-columns';
import type { SongItemProps, SongListActions } from '../types';

type SongTableRowProps = {
  bestScore?: number;
  actions: SongListActions;
} & SongItemProps;

export const SongTableRow = memo(
  ({
    song,
    index,
    isFocused,
    isSelected,
    onSelect,
    picking,
    bestScore,
    actions,
  }: SongTableRowProps) => {
    const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>) => {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }
      event.preventDefault();
      onSelect(song);
    };

    return (
      <tr
        tabIndex={0}
        data-song-index={index}
        aria-selected={isSelected}
        onClick={() => onSelect(song)}
        onKeyDown={onKeyDown}
        className={cn(
          'cursor-pointer border-b border-border/70 outline-none [&>td]:bg-background [&>td]:transition-colors hover:[&>td]:bg-accent focus-visible:[&>td]:bg-primary/15',
          (isFocused || isSelected) && '[&>td]:bg-primary/15 hover:[&>td]:bg-primary/20',
        )}
      >
        {picking === undefined ? null : (
          <td className="w-8 py-1.5 pl-2">
            <Checkbox
              checked={picking.checked}
              tabIndex={-1}
              aria-label={t('library.selection.pick', { title: song.title })}
              onClick={(event) => event.stopPropagation()}
              onCheckedChange={() => onSelect(song)}
            />
          </td>
        )}
        {SONG_COLUMNS.map((column) => (
          <td key={column.id} className={column.tdClassName}>
            {column.cell(song, bestScore, actions)}
          </td>
        ))}
      </tr>
    );
  },
);
