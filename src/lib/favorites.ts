"use client";

import { useQuery } from "@tanstack/react-query";
import { api, type PropertyCardT } from "@/lib/api";
import { useAuth } from "@/lib/store";

type FavoritesPayload = { items?: PropertyCardT[] } | PropertyCardT[];

/** Shared favorites cache for cards, detail pages and the account favorites view. */
export function useFavoriteItems() {
  const { me } = useAuth();

  return useQuery({
    queryKey: ["favorites", me?.id ?? "anonymous"],
    queryFn: async () => {
      const response = await api.get<FavoritesPayload>("/api/favorites");
      if (Array.isArray(response)) return response;
      return Array.isArray(response?.items) ? response.items : [];
    },
    enabled: Boolean(me?.id),
    staleTime: 30_000,
  });
}
