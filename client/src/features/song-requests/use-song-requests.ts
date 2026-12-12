import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  createNodeToken,
  createRequest,
  createWishList,
  decideRequest,
  deleteWishList,
  editWishList,
  loadNodes,
  loadRequests,
  loadWishLists,
  revokeNode,
  searchCatalogue,
  type NewSongRequest,
  type RequestAction,
} from '@/bridge/song-requests';
import { t } from '@/i18n';
import { SONG_REQUESTS, STUDIO_NODES, WISH_LISTS } from '@/shared/query-keys';

const POLL_MS = 8000;
const MIN_SEARCH_LENGTH = 2;

/** Requests and whether the signed-in user may decide them. Polled only while a panel is mounted. */
export function useSongRequests() {
  return useQuery({
    queryKey: SONG_REQUESTS,
    queryFn: loadRequests,
    refetchInterval: POLL_MS,
  });
}

/** Studio nodes, each open Studio counting as online. */
export function useStudioNodes(enabled: boolean) {
  return useQuery({
    queryKey: STUDIO_NODES,
    queryFn: loadNodes,
    refetchInterval: POLL_MS,
    enabled,
  });
}

export function useCatalogueSearch(term: string) {
  const search = term.trim();

  return useQuery({
    queryKey: ['catalogue', search],
    queryFn: () => searchCatalogue(search),
    enabled: search.length >= MIN_SEARCH_LENGTH,
    staleTime: 60_000,
  });
}

const reportFailure = (error: unknown) => {
  toast.error(t('requests.failed', { value1: String(error) }));
};

export function useCreateRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: NewSongRequest) => createRequest(request),
    onSuccess: () => {
      toast.success(t('requests.sent'));
      return queryClient.invalidateQueries({ queryKey: SONG_REQUESTS });
    },
    onError: reportFailure,
  });
}

export function useDecideRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: RequestAction }) =>
      decideRequest(id, action),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SONG_REQUESTS }),
    onError: reportFailure,
  });
}

export function useNodeTokens() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: STUDIO_NODES });

  return {
    create: useMutation({
      mutationFn: (name: string) => createNodeToken(name),
      onSuccess: refresh,
      onError: reportFailure,
    }),
    revoke: useMutation({
      mutationFn: (id: string) => revokeNode(id),
      onSuccess: refresh,
      onError: reportFailure,
    }),
  };
}

/** The invite lists an administrator hands out, with what changes them. */
export function useWishLists(enabled: boolean) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: WISH_LISTS });

  return {
    lists: useQuery({ queryKey: WISH_LISTS, queryFn: loadWishLists, enabled }),
    create: useMutation({
      mutationFn: (list: { name: string; code: string }) => createWishList(list),
      onSuccess: refresh,
      onError: reportFailure,
    }),
    edit: useMutation({
      mutationFn: ({ id, change }: { id: string; change: { autoApprove: boolean } }) =>
        editWishList(id, change),
      onSuccess: refresh,
      onError: reportFailure,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteWishList(id),
      onSuccess: refresh,
      onError: reportFailure,
    }),
  };
}
