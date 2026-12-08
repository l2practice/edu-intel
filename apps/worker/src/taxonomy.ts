import { DEFAULT_TAXONOMY, DnuTaxonomy } from "@eduintel/shared";
import { COL, type DocStore } from "./store/types";

export const TAXONOMY_DOC = "dnuTaxonomy";

/** The owner's groups/topics/keywords; the built-in default until they save their own. */
export async function loadTaxonomy(store: DocStore, uid: string): Promise<DnuTaxonomy> {
  const r = await store.get<DnuTaxonomy>(COL.prefs(uid), TAXONOMY_DOC);
  const p = r ? DnuTaxonomy.safeParse(r.data) : null;
  return p?.success ? p.data : DEFAULT_TAXONOMY;
}
