import type { MicCaptureOptions } from '@/types/MicCaptureOptions';
import type { MicrophoneInfo } from '@/types/MicrophoneInfo';
import type { MicSampleFrame } from '@/types/MicSampleFrame';

import type { MicSamplesCallback, StopListening } from './microphone-samples';
import { setWebMicMonitorGain, webMicrophoneAdapter } from './microphone.web';

export type { MicSamplesCallback, StopListening } from './microphone-samples';
export type { MicCaptureOptions, MicSampleFrame };

export type MicrophoneAdapter = {
  listDevices(combineChannels: boolean): Promise<MicrophoneInfo[]>;
  startCapture(
    captureId: string,
    preferred: string | null,
    options: MicCaptureOptions,
  ): Promise<string>;
  stopCapture(captureId: string): Promise<void>;
  setMonitoring(captureId: string, enabled: boolean): Promise<void>;
  subscribe(captureId: string, cb: MicSamplesCallback): Promise<StopListening>;
};

export const microphoneAdapter: MicrophoneAdapter = webMicrophoneAdapter;

export const listMicrophones = (combineChannels = true): Promise<MicrophoneInfo[]> =>
  microphoneAdapter.listDevices(combineChannels);

const DEFAULT_CAPTURE_ID = 'default';

export const startMicCapture = (
  preferred: string | null,
  options: MicCaptureOptions,
): Promise<string> => microphoneAdapter.startCapture(DEFAULT_CAPTURE_ID, preferred, options);

export const stopMicCapture = (): Promise<void> =>
  microphoneAdapter.stopCapture(DEFAULT_CAPTURE_ID);

/** Pushes a new monitor gain to the active capture. */
export const updateMicMonitorGain = (value: number): void => {
  setWebMicMonitorGain(value);
};
