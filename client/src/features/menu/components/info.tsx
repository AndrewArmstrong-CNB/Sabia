import { useRef } from 'react';

import { openUrl } from '@/bridge/opener';
import { useDialog } from '@/features/menu/hooks/use-dialog';
import { useDialogNav } from '@/features/menu/hooks/use-dialog-nav';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Separator } from '@/shared/components/ui/separator';
import { Table, TableBody, TableCell, TableRow } from '@/shared/components/ui/table';
import { cn } from '@/shared/utils/cn';

import { version } from '../../../../package.json';

const GithubIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

const attributions = [
  { name: 'menu.info.attributions.basedOn', value: 'Nightingale by rzru — GPL-3.0' },
  { name: 'menu.info.attributions.videoBackgrounds', value: 'Pixabay (pixabay.com)' },
  { name: 'menu.info.attributions.lyricsData', value: 'LRCLIB (lrclib.net)' },
  {
    name: 'menu.info.attributions.stemSeparation',
    value: 'UVR — MIT / Demucs by Meta Research — MIT',
  },
  {
    name: 'menu.info.attributions.speechRecognition',
    value: 'WhisperX / OpenAI Whisper, NVIDIA Parakeet',
  },
  {
    name: 'menu.info.attributions.forcedAlignment',
    value: 'WhisperX, torchaudio, Qwen3-ForcedAligner, SOFA',
  },
  {
    name: 'menu.info.attributions.cjkRomanization',
    value: 'fugashi, pypinyin, hangul-romanize, ToJyutping',
  },
] as const;

export const InfoDialog = () => {
  const { mode, close } = useDialog();

  const containerRef = useRef<HTMLDivElement>(null);

  const open = mode === 'about';

  const { focusedIndex } = useDialogNav({
    open,
    itemCount: 2,
    onBack: close,
    containerRef,
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <div ref={containerRef} className="contents">
          <DialogHeader>
            <DialogTitle className="text-2xl">Sabiá</DialogTitle>
            <p className="text-sm text-muted-foreground">
              {t('menu.info.karaokeFromYourMusicLibrary')}
            </p>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => void openUrl('https://github.com/AndrewArmstrong-CNB/sabia')}
                className={cn(
                  'focus-visible:ring-0 focus-visible:border-transparent',
                  focusedIndex === 0 && 'outline-2 outline-primary outline-offset-2',
                )}
              >
                <GithubIcon className="size-4" />
              </Button>
            </div>
            <div className="text-sm text-muted-foreground">
              <p>{t('menu.info.versionValue1', { value1: version })}</p>
              <p>{t('menu.info.licenseGpl30OrLater')}</p>
            </div>
          </DialogHeader>
          <Separator />
          <div className="space-y-2">
            <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('menu.info.attributions')}
            </h4>
            <Table>
              <TableBody>
                {attributions.map((attr) => (
                  <TableRow key={attr.name}>
                    <TableCell className="text-muted-foreground">{t(attr.name)}</TableCell>
                    <TableCell className="font-medium">{attr.value}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={close}
              className={cn(
                'focus-visible:ring-0 focus-visible:border-transparent',
                focusedIndex === 1 && 'ring-2 ring-primary',
              )}
            >
              {t('common.actions.close')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
};
