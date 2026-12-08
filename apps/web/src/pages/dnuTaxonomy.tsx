import { classifyByKeywords, DEFAULT_TAXONOMY, type DnuGroup, type DnuTaxonomy, newTaxonomyId, type PrivateDocument } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Button, Card } from "../components/ui";
import { ApiError, api, get } from "../lib/api";

/** The owner's groups (tabs) → topics (tree branches). Falls back to the default while loading. */
export function useTaxonomy(): { tax: DnuTaxonomy; isDefault: boolean; loading: boolean } {
  const q = useQuery({ queryKey: ["dnu-taxonomy"], queryFn: () => get<{ taxonomy: DnuTaxonomy; isDefault: boolean }>("/api/dnu/taxonomy") });
  return { tax: q.data?.taxonomy ?? DEFAULT_TAXONOMY, isDefault: q.data?.isDefault ?? true, loading: q.isLoading };
}

export const OTHER_TOPIC = "Khác / chưa rõ chủ đề";

/** The tree branch of a document within its group: its saved topic, the AI's, else keywords on the subject. */
export function topicOf(d: PrivateDocument, g: DnuGroup, tax: DnuTaxonomy): string {
  const names = g.topics.map((t) => t.name);
  for (const t of [d.topic, d.extraction?.topic]) if (t && names.includes(t)) return t;
  return classifyByKeywords(tax, `${d.subject ?? ""} ${d.fileName}`, g.label).topic ?? OTHER_TOPIC;
}

interface DraftTopic { id: string; name: string; kw: string }
interface DraftGroup { id: string; short: string; label: string; topics: DraftTopic[] }

const toDraft = (t: DnuTaxonomy): DraftGroup[] => t.groups.map((g) => ({ id: g.id, short: g.short, label: g.label, topics: g.topics.map((x) => ({ id: x.id, name: x.name, kw: x.keywords.join(", ") })) }));
const fromDraft = (d: DraftGroup[]): DnuTaxonomy => ({
  groups: d.map((g) => ({
    id: g.id,
    short: g.short.trim(),
    label: g.label.trim() || g.short.trim(),
    topics: g.topics.filter((t) => t.name.trim()).map((t) => ({ id: t.id, name: t.name.trim(), keywords: [...new Set(t.kw.split(/[,;\n]/).map((k) => k.trim()).filter((k) => k.length >= 2))] })),
  })),
});
const move = <T,>(xs: T[], i: number, by: number): T[] => {
  const j = i + by;
  if (j < 0 || j >= xs.length) return xs;
  const n = [...xs];
  [n[i], n[j]] = [n[j]!, n[i]!];
  return n;
};

/**
 * "Quản lý nhóm": add, rename, reorder and delete groups and their topics/keywords. Deleting a group
 * never deletes documents: they go to "Chưa phân nhóm".
 */
export function TaxonomyEditor({ tax, isDefault, docs, onClose }: { tax: DnuTaxonomy; isDefault: boolean; docs: PrivateDocument[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<DraftGroup[]>(() => toDraft(tax));
  const [openId, setOpenId] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (t: DnuTaxonomy) => api<{ renamed: number; ungrouped: number; updated: number }>("PUT", "/api/dnu/taxonomy", { taxonomy: t }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["dnu-taxonomy"] });
      void qc.invalidateQueries({ queryKey: ["docs"] });
      setDone(`Đã lưu.${r.renamed ? ` ${r.renamed} văn bản đổi sang tên nhóm mới.` : ""}${r.ungrouped ? ` ${r.ungrouped} văn bản về “Chưa phân nhóm”.` : ""}`);
    },
  });
  const countOf = (label: string) => docs.filter((d) => d.category === label).length;
  const setG = (i: number, p: Partial<DraftGroup>) => setDraft((d) => d.map((g, k) => (k === i ? { ...g, ...p } : g)));
  const setT = (i: number, j: number, p: Partial<DraftTopic>) => setG(i, { topics: draft[i]!.topics.map((t, k) => (k === j ? { ...t, ...p } : t)) });
  const removeGroup = (i: number) => {
    const g = draft[i]!;
    const old = tax.groups.find((x) => x.id === g.id);
    const n = old ? countOf(old.label) : 0;
    if (!window.confirm(`Xoá nhóm “${g.short || g.label}”?${n ? ` ${n} văn bản trong nhóm sẽ chuyển về “Chưa phân nhóm” (không xoá văn bản).` : ""} Thay đổi chỉ áp dụng khi bấm Lưu.`)) return;
    setDraft((d) => d.filter((_, k) => k !== i));
  };
  const addGroup = () => {
    const id = newTaxonomyId("g");
    setDraft((d) => [...d, { id, short: "", label: "", topics: [] }]);
    setOpenId(id);
  };
  const invalid = draft.some((g) => !g.short.trim());
  const inp = "h-10 w-full rounded-lg border border-line bg-bg px-2 text-sm";
  return (
    <Card className="mb-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-navy">Quản lý nhóm công văn</h3>
        <span className="text-xs text-muted">Mỗi nhóm là một tab; chủ đề là nhánh của cây. Từ khoá (cách nhau bằng dấu phẩy) dùng để tự phân loại khi quét, không cần AI. Dùng * cho “có chữ ở giữa”, ví dụ thưởng*bài báo.</span>
        <button type="button" aria-label="Đóng quản lý nhóm" onClick={onClose} className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-bg"><X size={18} aria-hidden /></button>
      </div>
      <ol className="grid gap-2">
        {draft.map((g, i) => (
          <li key={g.id} className="rounded-lg border border-line p-2">
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid min-w-[10rem] flex-1 gap-1 text-xs">Tên tab<input className={inp} value={g.short} maxLength={40} onChange={(e) => setG(i, { short: e.target.value })} /></label>
              <label className="grid min-w-[14rem] flex-[2] gap-1 text-xs">Tên đầy đủ (ghi vào Sổ và tên thư mục Drive)<input className={inp} value={g.label} maxLength={100} onChange={(e) => setG(i, { label: e.target.value })} placeholder={g.short} /></label>
              <div className="flex items-center gap-1">
                <Button variant="ghost" ariaLabel={`Đưa nhóm ${g.short} lên`} onClick={() => setDraft((d) => move(d, i, -1))} disabled={i === 0}><ArrowUp size={16} aria-hidden /></Button>
                <Button variant="ghost" ariaLabel={`Đưa nhóm ${g.short} xuống`} onClick={() => setDraft((d) => move(d, i, 1))} disabled={i === draft.length - 1}><ArrowDown size={16} aria-hidden /></Button>
                <Button variant="ghost" onClick={() => setOpenId(openId === g.id ? null : g.id)}>{openId === g.id ? "Ẩn chủ đề" : `Chủ đề (${g.topics.length})`}</Button>
                <Button variant="ghost" ariaLabel={`Xoá nhóm ${g.short}`} onClick={() => removeGroup(i)}><Trash2 size={16} aria-hidden /></Button>
              </div>
            </div>
            {openId === g.id && (
              <ul className="mt-2 grid gap-2 border-t border-line pt-2">
                {g.topics.map((t, j) => (
                  <li key={t.id} className="flex flex-wrap items-end gap-2">
                    <label className="grid min-w-[12rem] flex-1 gap-1 text-xs">Chủ đề<input className={inp} value={t.name} maxLength={120} onChange={(e) => setT(i, j, { name: e.target.value })} /></label>
                    <label className="grid min-w-[14rem] flex-[2] gap-1 text-xs">Từ khoá<input className={inp} value={t.kw} onChange={(e) => setT(i, j, { kw: e.target.value })} placeholder="vd: lịch thi, coi thi" /></label>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" ariaLabel={`Đưa chủ đề ${t.name} lên`} onClick={() => setG(i, { topics: move(g.topics, j, -1) })} disabled={j === 0}><ArrowUp size={16} aria-hidden /></Button>
                      <Button variant="ghost" ariaLabel={`Đưa chủ đề ${t.name} xuống`} onClick={() => setG(i, { topics: move(g.topics, j, 1) })} disabled={j === g.topics.length - 1}><ArrowDown size={16} aria-hidden /></Button>
                      <Button variant="ghost" ariaLabel={`Xoá chủ đề ${t.name}`} onClick={() => setG(i, { topics: g.topics.filter((_, k) => k !== j) })}><Trash2 size={16} aria-hidden /></Button>
                    </div>
                  </li>
                ))}
                <li><Button variant="ghost" onClick={() => setG(i, { topics: [...g.topics, { id: newTaxonomyId("t"), name: "", kw: "" }] })}><Plus size={14} aria-hidden /> Thêm chủ đề</Button></li>
              </ul>
            )}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={addGroup}><Plus size={14} aria-hidden /> Thêm nhóm</Button>
        <Button variant="primary" onClick={() => { setDone(null); save.mutate(fromDraft(draft)); }} disabled={save.isPending || invalid}>{save.isPending ? "Đang lưu…" : "Lưu"}</Button>
        <Button variant="ghost" onClick={() => setDraft(toDraft(tax))}>Bỏ thay đổi</Button>
        {!isDefault && <Button variant="ghost" onClick={() => window.confirm("Thay danh sách bằng 6 nhóm mặc định? (Chỉ áp dụng khi bấm Lưu.)") && setDraft(toDraft(DEFAULT_TAXONOMY))}>Về mặc định</Button>}
        {invalid && <span className="text-xs text-warn">Nhóm nào cũng cần tên tab.</span>}
        {done && <span className="text-sm text-ok">{done}</span>}
        {save.isError && <span className="text-sm text-bad">{save.error instanceof ApiError ? save.error.message : "Lỗi"}</span>}
      </div>
      <p className="mt-2 text-xs text-muted">Xoá nhóm hay chủ đề không xoá văn bản. Đổi tên nhóm: văn bản trong app đổi theo; thư mục Drive và Sổ của các lần quét trước giữ tên cũ, tệp mới vào thư mục mang tên mới.</p>
    </Card>
  );
}
