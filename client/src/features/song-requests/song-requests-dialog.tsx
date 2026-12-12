import { useDialog } from '@/features/menu/hooks/use-dialog';
import { SongRequestsPanel } from '@/features/song-requests/song-requests-panel';
import { t } from '@/i18n';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';

export const SongRequestsDialog = () => {
  const { mode, close } = useDialog();

  return (
    <Dialog open={mode === 'song-requests'} onOpenChange={close}>
      <DialogContent className="max-h-[85dvh] overflow-x-hidden overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('requests.title')}</DialogTitle>
          <DialogDescription>{t('requests.description')}</DialogDescription>
        </DialogHeader>
        <SongRequestsPanel />
      </DialogContent>
    </Dialog>
  );
};
