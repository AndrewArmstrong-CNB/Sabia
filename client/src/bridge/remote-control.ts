import { z } from 'zod';

import { invoke, tvHeaders } from './runtime';

const remoteInfoSchema = z.object({
  url: z.string().nullable(),
  qrSvg: z.string().nullable(),
  invite: z.string().nullable(),
});

export type RemoteInfo = z.infer<typeof remoteInfoSchema>;

const parse = (value: unknown): RemoteInfo => remoteInfoSchema.parse(value);

const interfaceLanguageSchema = z.string().nullable();

/** The host's interface language, so the phone matches the host's choice. */
export const loadInterfaceLanguage = async (): Promise<string | null> =>
  interfaceLanguageSchema.parse(await invoke('load_interface_language'));

/** Describes the LAN queue link served by the server this page is talking to. */
export const loadRemoteInfo = async (): Promise<RemoteInfo> => {
  const response = await fetch('/api/remote', { headers: tvHeaders() });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return parse(await response.json());
};
