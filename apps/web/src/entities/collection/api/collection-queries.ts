import {
  type CollectionDetails,
  getCollection,
  type ListCollectionsData,
  listCollections,
} from '@pay-tracker/contracts';
import { type QueryClient, useQuery } from '@tanstack/react-query';

import { unwrapApiResult } from '../../../shared/api';

export type CollectionsListParams = NonNullable<ListCollectionsData['query']>;

export const collectionQueryKeys = {
  all: ['collections'] as const,
  lists: () => [...collectionQueryKeys.all, 'list'] as const,
  list: (params: CollectionsListParams) => [...collectionQueryKeys.lists(), params] as const,
  detail: (collectionId: string) => [...collectionQueryKeys.all, 'detail', collectionId] as const,
};

export function useCollections(params: CollectionsListParams) {
  return useQuery({
    queryKey: collectionQueryKeys.list(params),
    queryFn: async () => unwrapApiResult(await listCollections({ query: params })),
    placeholderData: (previous) => previous,
  });
}

export function useCollection(collectionId: string) {
  return useQuery({
    queryKey: collectionQueryKeys.detail(collectionId),
    queryFn: async () => unwrapApiResult(await getCollection({ path: { collectionId } })),
  });
}

export function storeCollection(queryClient: QueryClient, collection: CollectionDetails): void {
  queryClient.setQueryData(collectionQueryKeys.detail(collection.id), collection);
}

export async function invalidateCollectionData(
  queryClient: QueryClient,
  collectionId?: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: collectionQueryKeys.lists() }),
    collectionId
      ? queryClient.invalidateQueries({ queryKey: collectionQueryKeys.detail(collectionId) })
      : undefined,
  ]);
}
