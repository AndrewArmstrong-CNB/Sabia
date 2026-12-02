import { EllipsisIcon, ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useRefreshMetadata } from '@/features/library/hooks/use-refresh-metadata';
import { useMenuFocus } from '@/features/menu/providers/menu-focus-context';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { cn } from '@/shared/utils/cn';

export const BulkActionsMenu = () => {
  const { refreshMetadataAll } = useRefreshMetadata();

  const [open, setOpen] = useState(false);
  const { focus, actionsRef } = useMenuFocus();

  useEffect(() => {
    const actions = actionsRef.current;
    actions.onConfirmActions = (index) => {
      if (index !== 1) {
        return false;
      }
      setOpen(true);
      return true;
    };

    return () => {
      actions.onConfirmActions = null;
    };
  }, [actionsRef]);

  const isActionsFocused =
    focus.active && focus.panel === 'songList' && focus.actionsFocused && focus.actionsIndex === 1;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          data-actions-index="1"
          aria-label={t('library.bulkActionsMenu.actionsOnFilteredSongs')}
          title={t('common.actions.label')}
          className={cn(
            'border-input bg-input/20 focus-visible:border-transparent focus-visible:ring-0 dark:bg-input/30',
            isActionsFocused && 'ring-2 ring-primary',
          )}
        >
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel>{t('library.bulkActionsMenu.allSongs')}</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => void refreshMetadataAll()}>
          <ImageIcon />
          {t('library.bulkActionsMenu.refreshMetadata')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
