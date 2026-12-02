export type BackgroundDraft = {
  sourceType: 'upload' | 'url';
  name: string;
  url: string;
  file: File | undefined;
};

export const createBackgroundDraft = (): BackgroundDraft => ({
  sourceType: 'upload',
  name: '',
  url: '',
  file: undefined,
});

export function canSubmitBackground(draft: BackgroundDraft, busy: boolean): boolean {
  if (busy || draft.name.trim() === '') {
    return false;
  }
  if (draft.sourceType === 'url') {
    return draft.url.trim() !== '';
  }
  return draft.file !== undefined;
}
