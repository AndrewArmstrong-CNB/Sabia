/// <reference types="vite/client" />

import type { ServerFlags } from './bridge/server-flags';
import type { AppConfig } from './types/AppConfig';
import type { MediaEndpoint } from './types/MediaEndpoint';
import type { SongsMeta } from './types/SongsMeta';

declare global {
  interface Window {
    __SABIA_APP_CONFIG__?: AppConfig;
    __SABIA_MEDIA_ENDPOINT__?: MediaEndpoint;
    __SABIA_SERVER_FLAGS__?: ServerFlags;
    __SABIA_SONGS_META__?: SongsMeta;
    webkitAudioContext?: typeof AudioContext;
  }
}
