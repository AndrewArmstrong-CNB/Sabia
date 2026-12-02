import { z } from 'zod';

import type { AppConfig } from '@/types/AppConfig';
import type { CustomBackground } from '@/types/CustomBackground';

import { playbackAdapter } from './playback';
import { invoke } from './runtime';
import { appConfigSchema } from './schemas';

const MAX_SHADER_BYTES = 256 * 1024;

async function parseConfigResponse(response: Response): Promise<AppConfig> {
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(message || `HTTP ${response.status}`);
  }
  return appConfigSchema.parse(await response.json());
}

export async function importCustomBackgroundFile(input: {
  name: string;
  file?: File;
}): Promise<AppConfig> {
  if (!input.file) {
    throw new Error('Choose a background file');
  }
  const form = new FormData();
  form.append('name', input.name);
  form.append('file', input.file);
  return parseConfigResponse(
    await fetch('/api/backgrounds/upload', {
      method: 'POST',
      body: form,
    }),
  );
}

export async function addCustomBackgroundUrl(input: {
  name: string;
  url: string;
}): Promise<AppConfig> {
  const value = await invoke('add_custom_background_url', input);
  return appConfigSchema.parse(value);
}

export async function removeCustomBackground(id: string): Promise<AppConfig> {
  const value = await invoke('remove_custom_background', { id });
  return appConfigSchema.parse(value);
}

export async function resolveCustomBackgroundUrl(background: CustomBackground): Promise<string> {
  if (background.source.kind === 'url') {
    return background.source.url;
  }
  const value = await invoke('resolve_custom_background_path', { id: background.id });
  const path = z.string().parse(value);
  return playbackAdapter.toMediaUrl(path);
}

export async function loadCustomShaderSource(
  background: CustomBackground,
  signal?: AbortSignal,
): Promise<string> {
  if (background.background_type !== 'shader') {
    throw new Error('Custom background is not a shader');
  }
  if (background.source.kind === 'managed') {
    return z.string().parse(await invoke('load_custom_background_shader', { id: background.id }));
  }

  const response = await fetch(background.source.url, { signal });
  if (!response.ok) {
    throw new Error(`Shader request failed with HTTP ${response.status}`);
  }
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_SHADER_BYTES) {
    throw new Error('Shader exceeds 256 KiB limit');
  }
  const source = await response.text();
  if (new TextEncoder().encode(source).byteLength > MAX_SHADER_BYTES) {
    throw new Error('Shader exceeds 256 KiB limit');
  }
  return source;
}
