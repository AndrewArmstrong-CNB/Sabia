import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { setSongLanguage } from '@/bridge/songs';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Field } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';
import { MENU, SONGS, SONGS_META } from '@/shared/query-keys';
import type { LanguageEdit } from '@/types/LanguageEdit';

import { AUTO_LANGUAGE, LanguageSelect } from './language-select';

type SetLanguageDialogProps = {
  hashes: readonly string[];
  onClose: () => void;
  onDone: () => void;
};

export const SetLanguageDialog = ({ hashes, onClose, onDone }: SetLanguageDialogProps) => {
  const queryClient = useQueryClient();
  const [language, setLanguage] = useState('');
  const [saving, setSaving] = useState(false);

  const apply = async () => {
    const edit: LanguageEdit =
      language === AUTO_LANGUAGE ? { kind: 'auto' } : { kind: 'set', code: language };
    setSaving(true);
    try {
      const count = await setSongLanguage([...hashes], edit);
      for (const key of [MENU, SONGS, SONGS_META]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      toast.success(t('library.selection.languageSet', { count }));
      onDone();
    } catch (error) {
      toast.error(
        t('library.selection.languageFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void apply();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t('library.selection.setLanguageTitle', { count: hashes.length })}
            </DialogTitle>
            <DialogDescription>{t('library.selection.setLanguageDescription')}</DialogDescription>
          </DialogHeader>
          <Field>
            <Label htmlFor="set-language">{t('library.editMetadata.language')}</Label>
            <LanguageSelect id="set-language" value={language} onChange={setLanguage} required />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common.actions.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={saving || language === ''}>
              {t('library.selection.setLanguageApply')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
