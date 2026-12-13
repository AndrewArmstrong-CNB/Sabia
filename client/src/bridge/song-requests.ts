import { z } from 'zod';

import { invoke } from './runtime';

const catalogueResultSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  year: z.number().nullable(),
  durationSecs: z.number().nullable(),
  coverUrl: z.string().nullable(),
  previewUrl: z.string().nullable().optional(),
  lyrics: z.enum(['word', 'line', 'plain', 'none']).nullable().optional(),
});

const requestStatusSchema = z.enum([
  'pending',
  'approved',
  'claimed',
  'processing',
  'done',
  'failed',
  'rejected',
]);

const songRequestSchema = z.object({
  id: z.string(),
  created: z.number(),
  requestedBy: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  year: z.number().nullable(),
  coverUrl: z.string().nullable(),
  referenceUrl: z.string().nullable(),
  status: requestStatusSchema,
  nodeName: z.string().nullable(),
  message: z.string().nullable(),
});

const requestListSchema = z.object({
  admin: z.boolean(),
  requests: z.array(songRequestSchema),
});

const nodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  online: z.boolean(),
  version: z.string(),
  aiReady: z.boolean(),
  busy: z.string().nullable(),
});

const nodeTokenSchema = z.object({ nodeId: z.string(), token: z.string() });

export type CatalogueResult = z.infer<typeof catalogueResultSchema>;
export type RequestStatus = z.infer<typeof requestStatusSchema>;
export type SongRequest = z.infer<typeof songRequestSchema>;
export type RequestList = z.infer<typeof requestListSchema>;
export type StudioNode = z.infer<typeof nodeSchema>;
export type RequestAction = 'approve' | 'reject' | 'retry' | 'cancel';

export type NewSongRequest = {
  title: string;
  artist: string;
  album: string;
  genre: string | null;
  year: number | null;
  coverUrl: string | null;
  referenceUrl: string | null;
};

const send = async (path: string, method: string, body?: unknown): Promise<Response> => {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response;
};

export const searchCatalogue = async (term: string): Promise<CatalogueResult[]> =>
  z.array(catalogueResultSchema).parse(await invoke<unknown>('search_catalogue', { term }));

export const loadRequests = async (): Promise<RequestList> =>
  requestListSchema.parse(await (await send('/api/requests', 'GET')).json());

export const createRequest = async (request: NewSongRequest): Promise<void> => {
  await send('/api/requests', 'POST', request);
};

export const decideRequest = async (id: string, action: RequestAction): Promise<void> => {
  await send(`/api/requests/${encodeURIComponent(id)}/${action}`, 'POST');
};

export const loadNodes = async (): Promise<StudioNode[]> =>
  z.array(nodeSchema).parse(await (await send('/api/nodes', 'GET')).json());

/** The token is shown once; the server keeps only a hash of it. */
export const createNodeToken = async (name: string): Promise<string> =>
  nodeTokenSchema.parse(await (await send('/api/nodes', 'POST', { name })).json()).token;

export const revokeNode = async (id: string): Promise<void> => {
  await send(`/api/nodes/${encodeURIComponent(id)}`, 'DELETE');
};

const wishListSchema = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string(),
  autoApprove: z.boolean(),
  profiles: z.number(),
  requests: z.number(),
});

export type WishList = z.infer<typeof wishListSchema>;

export const loadWishLists = async (): Promise<WishList[]> =>
  z.array(wishListSchema).parse(await (await send('/api/wish-lists', 'GET')).json());

export const createWishList = async (list: { name: string; code: string }): Promise<void> => {
  await send('/api/wish-lists', 'POST', {
    name: list.name,
    code: list.code.trim() === '' ? null : list.code,
  });
};

export const editWishList = async (
  id: string,
  change: { name?: string; code?: string; autoApprove?: boolean },
): Promise<void> => {
  await send(`/api/wish-lists/${encodeURIComponent(id)}`, 'PUT', change);
};

export const deleteWishList = async (id: string): Promise<void> => {
  await send(`/api/wish-lists/${encodeURIComponent(id)}`, 'DELETE');
};
