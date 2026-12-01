import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { modelMatchKey, type Model } from "./models";
import { featured } from "./offlineModels";

let catalogRequest: Promise<Model[]> | undefined;

export function useModelCatalog() {
  const [catalog, setCatalog] = useState<Model[]>([]);
  useEffect(() => {
    let active = true;
    catalogRequest ??= invoke<Model[]>("list_public_models").catch(() => {
      catalogRequest = undefined;
      return [];
    });
    void catalogRequest.then((models) => {
      if (active) setCatalog(models);
    });
    return () => {
      active = false;
    };
  }, []);

  return useMemo(() => {
    const index = new Map<string, Model[]>();
    for (const model of catalog) {
      const aliases = new Set(
        [model.id, model.name, `${model.provider}/${model.id}`].map(
          modelMatchKey,
        ),
      );
      for (const key of aliases) {
        const rows = index.get(key) ?? [];
        rows.push(model);
        index.set(key, rows);
      }
    }
    const suggested = [
      ...new Set([...featured, ...catalog].map(({ id }) => id)),
    ];
    return { suggested, byId: (id: string) => index.get(modelMatchKey(id)) };
  }, [catalog]);
}
