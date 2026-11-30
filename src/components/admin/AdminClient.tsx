"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { categoryOf, firstLine as pieceFirstLine, partLabel, type Piece, type WritingMeta } from "@/lib/writing";
import CategoryManager from "./CategoryManager";
import dynamic from "next/dynamic";
import WritingEditor, { NEW_SERIES, type PieceDraft } from "./WritingEditor";

// 방문 탭은 열 때만 불러온다(처음 화면을 가볍게)
const StatsPanel = dynamic(() => import("./StatsPanel"), { ssr: false, loading: () => <p className="admin-muted">불러오는 중…</p> });

// 사이트 주인용 관리 화면: 글(시·에세이·소설 …)을 쓰고 고치고, 작업 사진을 올린다. "방문" 탭에서는 방문 기록을 본다.
// 저장하면 서버가 GitHub 저장소에 커밋하고, Vercel이 사이트를 다시 만들어 1~2분 뒤 반영된다.

type Kind = "poems" | "works";
type L = { ko: string; en: string };
type Poem = Piece;
type Work = {
  title: L;
  date: string;
  medium: L;
  size: L;
  description?: L;
  link?: string;
  credit?: L;
  image?: string;
  category?: "painting" | "sculpture";
  width?: number;
  height?: number;
  hidden?: boolean;
};
type Item = Poem | Work;
type Loaded = { items: Item[]; sha: string };
// 서버가 화면과 함께 미리 읽어 보낸 목록(없으면 화면이 스스로 불러온다)
export type Initial = Partial<Record<Kind, Loaded>> & { meta?: { value: WritingMeta; sha: string } };

type PoemDraft = PieceDraft;
type SizeMode = "p8" | "l8" | "cm" | "var" | "free";
type WorkDraft = {
  titleKo: string;
  titleEn: string;
  year: string;
  month: string;
  mediumKo: string;
  mediumEn: string;
  sizeMode: SizeMode;
  h: string;
  w: string;
  sizeKo: string;
  sizeEn: string;
  descKo: string;
  descEn: string;
  link: string;
  creditKo: string;
  creditEn: string;
  category: "painting" | "sculpture";
  image: string;
  width: number;
  height: number;
  hidden?: boolean;
  upload?: { base64: string; preview: string };
};
type Draft = PoemDraft | WorkDraft;
type Editing = { index: number | null; draft: Draft; dirty: boolean };

const TABS: { id: Kind; label: string; add: string }[] = [
  { id: "poems", label: "글", add: "새 글 쓰기" },
  { id: "works", label: "작업", add: "새 작업 올리기" },
];

const NB = " ";
const SIZES: Record<"p8" | "l8" | "var", L> = {
  p8: { ko: `8절, 39.4${NB}×${NB}27.2${NB}cm`, en: `39.4${NB}×${NB}27.2${NB}cm` },
  l8: { ko: `8절, 27.2${NB}×${NB}39.4${NB}cm`, en: `27.2${NB}×${NB}39.4${NB}cm` },
  var: { ko: "가변 크기", en: "Dimensions variable" },
};
const CM = new RegExp(`^([\\d.]+)${NB}×${NB}([\\d.]+)${NB}cm$`);

// 오늘 날짜(한국 시간)
function today() {
  const d = new Date(Date.now() + 9 * 3600e3);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
const pad = (n: number) => String(n).padStart(2, "0");
const todayDot = () => {
  const t = today();
  return `${t.y}.${pad(t.m)}.${pad(t.d)}`;
};

// ---------- 목록 ↔ 편집 칸 ----------
function toDraft(kind: Kind, item?: Item, category = "poem"): Draft {
  if (kind === "poems") {
    const p = item as Poem | undefined;
    return {
      title: p?.title ?? "",
      date: p?.date ?? todayDot(),
      category: p ? categoryOf(p) : category,
      series: p?.series ?? "",
      part: p?.part ? String(p.part) : "",
      prose: !!p?.prose,
      hidden: !!p?.hidden,
      body: p?.body ?? "",
    };
  }
  const w = item as Work | undefined;
  const t = today();
  const [year, month] = w ? w.date.replace(/\.$/, "").split(". ") : [String(t.y), String(t.m)];
  const size = w?.size;
  let sizeMode: SizeMode = "p8";
  let h = "";
  let wd = "";
  if (size) {
    const same = (l: L) => l.ko === size.ko && l.en === size.en;
    const m = size.en.match(CM);
    if (same(SIZES.p8)) sizeMode = "p8";
    else if (same(SIZES.l8)) sizeMode = "l8";
    else if (same(SIZES.var)) sizeMode = "var";
    else if (m && size.ko === size.en) [sizeMode, h, wd] = ["cm", m[1], m[2]];
    else sizeMode = "free";
  }
  return {
    titleKo: w?.title.ko ?? "",
    titleEn: w?.title.en ?? "",
    year,
    month,
    mediumKo: w?.medium.ko ?? "",
    mediumEn: w?.medium.en ?? "",
    sizeMode,
    h,
    w: wd,
    sizeKo: size?.ko ?? "",
    sizeEn: size?.en ?? "",
    descKo: w?.description?.ko ?? "",
    descEn: w?.description?.en ?? "",
    link: w?.link ?? "",
    creditKo: w?.credit?.ko ?? "",
    creditEn: w?.credit?.en ?? "",
    category: w?.category ?? "painting",
    image: w?.image ?? "",
    width: w?.width ?? 0,
    height: w?.height ?? 0,
    hidden: !!w?.hidden,
  };
}

function fromDraft(kind: Kind, d: Draft): Item {
  if (kind === "poems") {
    const p = d as PoemDraft;
    const out: Poem = { title: p.title.trim(), date: p.date.trim(), body: p.body };
    if (p.category && p.category !== "poem") out.category = p.category;
    if (p.series) {
      out.series = p.series;
      out.part = Number(p.part);
    }
    if (p.prose) out.prose = true;
    if (p.hidden) out.hidden = true;
    return out;
  }
  const w = d as WorkDraft;
  const size: L =
    w.sizeMode === "cm"
      ? { ko: `${w.h.trim()}${NB}×${NB}${w.w.trim()}${NB}cm`, en: `${w.h.trim()}${NB}×${NB}${w.w.trim()}${NB}cm` }
      : w.sizeMode === "free"
        ? { ko: w.sizeKo, en: w.sizeEn }
        : SIZES[w.sizeMode];
  const out: Work = {
    title: { ko: w.titleKo.trim(), en: w.titleEn.trim() },
    date: `${w.year.trim()}. ${Number(w.month)}.`,
    medium: { ko: w.mediumKo, en: w.mediumEn },
    size,
  };
  if (w.descKo.trim() || w.descEn.trim()) out.description = { ko: w.descKo, en: w.descEn };
  if (w.link.trim()) out.link = w.link.trim();
  if (w.creditKo.trim() || w.creditEn.trim()) out.credit = { ko: w.creditKo.trim(), en: w.creditEn.trim() };
  if (w.image && w.image !== "pending") {
    out.image = w.image;
    if (w.category === "sculpture") out.category = "sculpture";
    out.width = w.width;
    out.height = w.height;
  }
  if (w.hidden) out.hidden = true;
  return out;
}

// 순서: 시·작업은 최근 것이 위. 같은 날짜면 새 글이 그 날짜 묶음의 최근 자리로 간다
function sortKey(kind: Kind, it: Item) {
  if (kind === "works") {
    const [y, m] = (it as Work).date.replace(/\.$/, "").split(". ");
    return `${y}.${pad(Number(m))}`;
  }
  return (it as Poem).date;
}
function place(kind: Kind, list: Item[], it: Item) {
  const k = sortKey(kind, it);
  const at = list.findIndex((x) => sortKey(kind, x) <= k);
  const next = [...list];
  next.splice(at === -1 ? next.length : at, 0, it);
  return next;
}

const name = (kind: Kind, it: Item, meta?: WritingMeta) => {
  if (kind === "works") return (it as Work).title.ko;
  const p = it as Poem;
  const s = p.series ? meta?.series.find((x) => x.id === p.series) : undefined;
  if (s) return partLabel(p) ? `${s.title} ${p.part}화: ${p.title}` : `${s.title} ${p.part}화`;
  return p.title;
};

// ---------- 사진: 브라우저에서 줄여(긴 변 2000px JPEG) 보내면 서버가 1400px WebP로 바꾼다 ----------
async function shrink(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("encode"))), "image/jpeg", 0.92));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const s = Math.min(1, 1400 / Math.max(w, h));
    return { base64: btoa(bin), preview: URL.createObjectURL(blob), width: Math.round(w * s), height: Math.round(h * s) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "work";

// ---------- 화면 ----------
const DRAFT_KEY = (k: Kind) => `sanlee-admin-draft:${k}`;
const store = {
  get(k: Kind): Editing | null {
    try {
      return JSON.parse(localStorage.getItem(DRAFT_KEY(k)) ?? "null");
    } catch {
      return null;
    }
  },
  set(k: Kind, e: Editing | null) {
    try {
      if (!e) localStorage.removeItem(DRAFT_KEY(k));
      // 사진 데이터는 너무 커서 임시 저장에서 뺀다
      else localStorage.setItem(DRAFT_KEY(k), JSON.stringify({ ...e, draft: { ...e.draft, upload: undefined } }));
    } catch {}
  },
};

type Notice = { text: string; commit?: string; url?: string; deploy?: "pending" | "success" | "failure" | "unknown" };

export default function AdminClient({ initial = {} }: { initial?: Initial }) {
  const [kind, setKind] = useState<Kind>("poems");
  const [meta, setMeta] = useState<{ value: WritingMeta; sha: string } | null>(initial.meta ?? null);
  const [filter, setFilter] = useState("");
  const [managing, setManaging] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [stats, setStats] = useState(false);
  const [data, setData] = useState<Partial<Record<Kind, Loaded>>>(() => ({ poems: initial.poems, works: initial.works }));
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saved, setSaved] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; conflict?: boolean } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async (k: Kind | "meta") => {
    setLoadError("");
    const res = await fetch(`/api/admin/content?kind=${k}`, { cache: "no-store" }).catch(() => null);
    if (res?.status === 401) return location.reload();
    const j = await res?.json().catch(() => null);
    if (!res?.ok || !j) return setLoadError(j?.error ?? "불러오지 못했어요");
    if (k === "meta") setMeta({ value: j.items, sha: j.sha });
    else setData((d) => ({ ...d, [k]: { items: j.items, sha: j.sha } }));
  }, []);

  useEffect(() => {
    if (!data[kind]) load(kind);
    // 글 탭은 분류·연작 목록도 같이 불러온다
    if (kind === "poems" && !meta) load("meta");
    setSaved(store.get(kind));
  }, [kind, data, meta, load]);

  // 쓰던 글은 이 기기에 임시 저장해 둔다(창을 닫아도 다시 불러올 수 있게)
  useEffect(() => {
    if (!editing?.dirty) return;
    store.set(kind, editing);
    setSavedAt(Date.now());
  }, [editing, kind]);
  useEffect(() => {
    if (!editing?.dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [editing?.dirty]);

  // 저장한 뒤 사이트에 반영될 때까지 Vercel 상태를 지켜본다(최대 6분)
  useEffect(() => {
    const sha = notice?.commit;
    if (!sha || notice.deploy !== "pending") return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      const j = await fetch(`/api/admin/deploy?sha=${sha}`, { cache: "no-store" })
        .then((r) => r.json())
        .catch(() => null);
      const state = j?.state ?? "unknown";
      if (state === "success" || state === "failure" || (state === "unknown" && tries > 6) || tries > 72) {
        clearInterval(timer);
        setNotice((n) => (n && n.commit === sha ? { ...n, deploy: state === "pending" ? "unknown" : state } : n));
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [notice?.commit, notice?.deploy]);

  const leave = () => !editing?.dirty || confirm("저장하지 않은 내용이 있어요. 그래도 나갈까요?");
  const switchTab = (k: Kind) => {
    if (stats && k === kind) return setStats(false);
    if (k === kind || !leave()) return;
    if (editing?.dirty) store.set(kind, null);
    setEditing(null);
    setError(null);
    setKind(k);
    setStats(false);
  };
  const openStats = () => {
    if (stats || !leave()) return;
    if (editing?.dirty) store.set(kind, null);
    setEditing(null);
    setError(null);
    setStats(true);
  };
  const open = (index: number | null) => {
    if (!leave()) return;
    const items = data[kind]?.items ?? [];
    setError(null);
    setEditing({ index, draft: toDraft(kind, index === null ? undefined : items[index], filter || "poem"), dirty: false });
    setSavedAt(null);
    top.current?.scrollIntoView({ block: "start" });
  };
  const close = () => {
    if (!leave()) return;
    store.set(kind, null);
    setSaved(null);
    setEditing(null);
    setError(null);
  };
  const resume = () => {
    if (!saved) return;
    setEditing({ ...saved, dirty: true });
    setSaved(null);
  };

  const save = async (remove = false) => {
    const cur = data[kind];
    if (!cur || !editing) return;
    let items = [...cur.items];
    const before = editing.index === null ? null : items[editing.index];
    if (editing.index !== null) items.splice(editing.index, 1);
    let message: string;
    let uploads: { path: string; base64: string }[] = [];
    let metaOut: { meta: WritingMeta; metaSha: string } | null = null;
    if (remove) {
      if (!before || !confirm(`「${name(kind, before, meta?.value)}」을(를) 지울까요? 사이트에서도 사라져요.`)) return;
      message = `「${name(kind, before, meta?.value)}」 지움`;
    } else {
      let draft = editing.draft;
      if (kind === "works") {
        const w = draft as WorkDraft;
        if (w.upload) {
          const used = new Set(cur.items.map((x) => (x as Work).image));
          let path = `/works/sanlee_${w.year.trim()}_${slug(w.titleEn)}.webp`;
          if (used.has(path)) path = path.replace(/\.webp$/, `-${Date.now().toString(36)}.webp`);
          uploads = [{ path, base64: w.upload.base64 }];
          draft = { ...w, image: path };
        }
      }
      if (kind === "poems") {
        const p = draft as PoemDraft;
        // 새 연작을 만들며 쓴 글: 연작을 분류 목록에 더해 글과 같은 커밋으로 저장한다
        if (p.series === NEW_SERIES) {
          if (!meta) return;
          const title = p.newSeries?.title.trim() ?? "";
          if (!title) return setError({ text: "새 연작의 제목을 적어 주세요" });
          const id = `s-${Date.now().toString(36)}`;
          const note = p.newSeries?.note.trim();
          metaOut = {
            meta: { ...meta.value, series: [...meta.value.series, { id, category: p.category, title, ...(note ? { note } : {}) }] },
            metaSha: meta.sha,
          };
          draft = { ...p, series: id, newSeries: undefined };
        }
      }
      const item = fromDraft(kind, draft);
      items = place(kind, items, item);
      // 숨기기만 바꿨으면 커밋 기록에도 그렇게 적는다
      const only = (it: Item) => JSON.stringify({ ...it, hidden: undefined, color: undefined });
      const verb = !before
        ? "새로 씀"
        : !!before.hidden !== !!item.hidden && only(before) === only(item) && !uploads.length
          ? item.hidden
            ? "숨김"
            : "다시 보임"
          : "고침";
      message = `「${name(kind, item, metaOut?.meta ?? meta?.value)}」 ${verb}`;
    }
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/content", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, items, sha: cur.sha, message, uploads, ...(metaOut ?? {}) }),
    }).catch(() => null);
    setBusy(false);
    if (res?.status === 401) return location.reload();
    const j = await res?.json().catch(() => null);
    if (!res?.ok || !j?.ok) {
      setError({ text: j?.error ?? (res?.status === 413 ? "사진이 너무 커요" : "저장하지 못했어요. 인터넷 연결을 확인해 주세요"), conflict: res?.status === 409 });
      return;
    }
    setData((d) => ({ ...d, [kind]: { items: j.items, sha: j.sha } }));
    if (j.meta && j.metaSha) setMeta({ value: j.meta, sha: j.metaSha });
    store.set(kind, null);
    setEditing(null);
    setNotice({ text: `${message}. 저장했어요.`, commit: j.commit, url: j.url, deploy: "pending" });
    top.current?.scrollIntoView({ block: "start" });
  };

  const logout = async () => {
    if (!leave()) return;
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => null);
    location.reload();
  };

  const tab = TABS.find((t) => t.id === kind)!;
  const items = data[kind]?.items;
  const set = (patch: Partial<Draft>) =>
    setEditing((e) => (e ? { ...e, dirty: true, draft: { ...e.draft, ...patch } as Draft } : e));

  return (
    <div ref={top} className="admin-wrap">
      {/* 맨 위 한 줄: 이름 · 탭 · 사이트 보기/로그아웃. 휴대폰에서는 탭이 아랫줄로 내려간다 */}
      <header className="admin-head">
        <h1>관리</h1>
        <div className="admin-tabs" role="tablist" aria-label="고칠 곳">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={!stats && kind === t.id} className={!stats && kind === t.id ? "on" : ""} onClick={() => switchTab(t.id)}>
              {t.label}
            </button>
          ))}
          <button type="button" role="tab" aria-selected={stats} className={stats ? "on" : ""} onClick={openStats}>
            방문
          </button>
        </div>
        <nav className="admin-head-links">
          <a href={stats ? "/" : kind === "works" ? "/works" : "/writing"} target="_blank" rel="noreferrer">
            사이트 보기 ↗
          </a>
          <button type="button" className="admin-link" onClick={logout}>
            로그아웃
          </button>
        </nav>
      </header>

      {stats ? (
        <StatsPanel />
      ) : (
        <>
      {notice && (
        <p className="admin-notice" role="status">
          {notice.text}{" "}
          {notice.deploy === "pending" && "사이트에 반영하는 중이에요(보통 1~2분)…"}
          {notice.deploy === "success" && "사이트에 반영됐어요."}
          {notice.deploy === "failure" && "사이트를 다시 만드는 데 실패했어요. Vercel 배포 기록을 확인해 주세요."}
          {notice.deploy === "unknown" && "보통 1~2분 뒤 사이트에 반영돼요."}{" "}
          {notice.url && (
            <a href={notice.url} target="_blank" rel="noreferrer">
              기록
            </a>
          )}
          <button type="button" className="admin-x" aria-label="닫기" onClick={() => setNotice(null)}>
            ×
          </button>
        </p>
      )}

      {loadError && (
        <p className="admin-error">
          {loadError}{" "}
          <button type="button" className="admin-link" onClick={() => load(kind)}>
            다시 시도
          </button>
        </p>
      )}

      {editing ? (
        <form
          className="admin-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="admin-edit-head">
            <button type="button" className="admin-back" onClick={close} disabled={busy}>
              ← {kind === "works" ? "작업" : "글"} 목록
            </button>
            <h2>
              {editing.index === null || !items?.[editing.index] ? (
                tab.add
              ) : (
                <>
                  <span className="admin-muted">고치기</span> {name(kind, items[editing.index], meta?.value)}
                </>
              )}
            </h2>
          </div>
          {kind === "poems" &&
            (meta ? (
              <WritingEditor
                d={editing.draft as PoemDraft}
                set={set}
                meta={meta.value}
                pieces={(items ?? []) as Poem[]}
                editingIndex={editing.index}
                savedAt={savedAt}
                onLocalSave={() => {
                  store.set(kind, editing);
                  setSavedAt(Date.now());
                }}
              />
            ) : (
              <p className="admin-muted">분류를 불러오는 중…</p>
            ))}
          {kind === "works" && <WorkFields d={editing.draft as WorkDraft} set={set} />}
          <label className="admin-check admin-hide">
            <input type="checkbox" checked={!!(editing.draft as { hidden?: boolean }).hidden} onChange={(e) => set({ hidden: e.target.checked })} />
            <span>
              사이트에서 숨기기
              <span className="af-hint">켜면 저장은 그대로 되고, 사이트에는 나오지 않아요. 여기 관리 화면에서는 계속 보이고 고칠 수 있어요.</span>
            </span>
          </label>
          {error && (
            <p className="admin-error" role="alert">
              {error.text}
              {error.conflict && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="admin-link"
                    onClick={() => {
                      setError(null);
                      load(kind);
                    }}
                  >
                    최신 내용 불러오기
                  </button>
                  {" "}(쓰던 글은 이 기기에 남아 있어요)
                </>
              )}
            </p>
          )}
          <div className="admin-actions">
            <button type="submit" className="admin-primary" disabled={busy || !data[kind]}>
              {busy ? "저장하는 중…" : "저장"}
            </button>
            <button type="button" onClick={close} disabled={busy}>
              취소
            </button>
            {editing.index !== null && (
              <button type="button" className="admin-danger" onClick={() => save(true)} disabled={busy}>
                지우기
              </button>
            )}
          </div>
        </form>
      ) : (
        <>
          {/* 목록 위 한 줄: 왼쪽은 거르기(글) 또는 개수(작업), 오른쪽은 할 일 */}
          <div className="admin-toolbar">
            {kind === "poems" && meta && items ? (
              <div className="admin-filter" role="tablist" aria-label="분류">
                {[{ id: "", ko: "전체" }, ...meta.value.categories].map((c) => {
                  const n = c.id ? (items as Poem[]).filter((p) => categoryOf(p) === c.id).length : items.length;
                  return (
                    <button key={c.id} type="button" role="tab" aria-selected={filter === c.id} className={filter === c.id ? "on" : ""} onClick={() => setFilter(c.id)}>
                      {c.ko || "(이름 없음)"} <span className="admin-muted">{n}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="admin-count">
                {items ? `작업 ${items.length}개` : ""}
                {items?.some((w) => w.hidden) && <span className="admin-muted"> · 숨김 {items.filter((w) => w.hidden).length}개</span>}
              </p>
            )}
            <div className="admin-actions">
              {kind === "poems" && meta && (
                <button type="button" className={managing ? "on" : ""} aria-pressed={managing} onClick={() => setManaging((v) => !v)}>
                  분류·연작 관리
                </button>
              )}
              <button type="button" className="admin-primary" onClick={() => open(null)} disabled={!items || (kind === "poems" && !meta)}>
                + {kind === "poems" && filter && meta ? `새 ${meta.value.categories.find((c) => c.id === filter)?.ko ?? "글"} 쓰기` : tab.add}
              </button>
            </div>
          </div>
          {saved && (
            <p className="admin-resume">
              쓰다 만 {kind === "works" ? "작업" : "글"}이 이 기기에 남아 있어요.{" "}
              <button type="button" className="admin-link" onClick={resume}>
                이어 쓰기
              </button>
            </p>
          )}
          {kind === "poems" && meta && managing && (
            <CategoryManager
              meta={meta.value}
              sha={meta.sha}
              pieces={(items ?? []) as Poem[]}
              onClose={() => setManaging(false)}
              onSaved={(value, sha, commit, url) => {
                setMeta({ value, sha });
                setManaging(false);
                if (filter && !value.categories.some((c) => c.id === filter)) setFilter("");
                setNotice({ text: "분류·연작을 저장했어요.", commit, url, deploy: "pending" });
              }}
            />
          )}
          {!items && !loadError && <p className="admin-muted">불러오는 중…</p>}
          {items && (
            <ol className={`admin-list ${kind === "works" ? "is-works" : ""}`}>
              {items.map((it, i) =>
                kind === "poems" && filter && categoryOf(it as Poem) !== filter ? null : (
                  <li key={i} className={it.hidden ? "is-hidden" : undefined}>
                    <button type="button" onClick={() => open(i)}>
                      <ListRow kind={kind} it={it} meta={meta?.value} />
                    </button>
                  </li>
                )
              )}
            </ol>
          )}
        </>
      )}
        </>
      )}
    </div>
  );
}

function ListRow({ kind, it, meta }: { kind: Kind; it: Item; meta?: WritingMeta }) {
  if (kind === "poems") {
    const p = it as Poem;
    const cat = meta?.categories.find((c) => c.id === categoryOf(p));
    const series = p.series ? meta?.series.find((s) => s.id === p.series) : undefined;
    return (
      <>
        <span className="al-main">
          <span className="al-title">
            {p.hidden && <span className="al-hidden">숨김</span>}
            <span className="al-cat">{cat?.ko ?? "시"}</span>
            {series && <span className="al-series">{series.title} · {p.part}화 </span>}
            {!series || partLabel(p) ? p.title : ""}
          </span>
          <span className="al-sub">{pieceFirstLine(p.body).replace(/⟦\d+⟧/g, "▇▇▇")}</span>
        </span>
        <span className="al-date">{p.date}</span>
      </>
    );
  }
  const w = it as Work;
  return (
    <>
      {w.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="al-thumb" src={w.image} alt="" loading="lazy" />
      ) : (
        <span className="al-thumb al-nothumb">↗</span>
      )}
      <span className="al-main">
        <span className="al-title">
          {w.hidden && <span className="al-hidden">숨김</span>}
          {w.title.ko}
        </span>
        <span className="al-sub">
          {w.image ? (w.category === "sculpture" ? "조각" : "그림") : "인터랙티브"} · {w.medium.ko}
        </span>
      </span>
      <span className="al-date">{w.date.replace(/\.$/, "")}</span>
    </>
  );
}

// ---------- 칸들 ----------
type SetFn = (p: Partial<Draft>) => void;

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="admin-field">
      <span className="af-label">{label}</span>
      {children}
      {hint && <span className="af-hint">{hint}</span>}
    </label>
  );
}

function WorkFields({ d, set }: { d: WorkDraft; set: SetFn }) {
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  const pick = async (file?: File) => {
    if (!file) return;
    setReading(true);
    setFileError("");
    try {
      const s = await shrink(file);
      set({ upload: { base64: s.base64, preview: s.preview }, width: s.width, height: s.height, image: d.image || "pending" });
    } catch {
      setFileError("이 사진을 읽지 못했어요. JPEG나 PNG로 다시 골라 주세요.");
    }
    setReading(false);
  };
  const preview = d.upload?.preview ?? (d.image && d.image !== "pending" ? d.image : "");
  // 넓은 화면: 왼쪽에 사진, 오른쪽에 글 칸. 좁은 화면에서는 위아래로
  return (
    <div className="wf">
      <div className="wf-media">
      <Field label="사진" hint="고르면 이 기기에서 줄여서 올리고, 사이트에는 긴 변 1400px WebP로 들어가요. 링크만 있는 작업(인터랙티브)은 비워 둬요.">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="af-preview" src={preview} alt="" />
        ) : (
          <span className="af-preview af-nopreview">사진 없음</span>
        )}
        <input type="file" accept="image/*" onChange={(e) => pick(e.target.files?.[0])} disabled={reading} />
        {reading && <span className="admin-muted">사진을 준비하는 중…</span>}
        {fileError && <span className="admin-error">{fileError}</span>}
      </Field>
      {d.image && (
        <fieldset className="admin-row">
          <legend className="af-label">분류</legend>
          {(["painting", "sculpture"] as const).map((c) => (
            <label key={c} className="admin-check">
              <input type="radio" name="category" checked={d.category === c} onChange={() => set({ category: c })} /> {c === "painting" ? "그림" : "조각"}
            </label>
          ))}
        </fieldset>
      )}
      </div>
      <div className="wf-fields">
      <div className="admin-row">
        <Field label="제목(한국어)">
          <input value={d.titleKo} onChange={(e) => set({ titleKo: e.target.value })} required />
        </Field>
        <Field label="제목(영어)">
          <input value={d.titleEn} onChange={(e) => set({ titleEn: e.target.value })} required />
        </Field>
      </div>
      <div className="admin-row">
        <Field label="연도">
          <input value={d.year} onChange={(e) => set({ year: e.target.value })} pattern="\d{4}" inputMode="numeric" required />
        </Field>
        <Field label="월">
          <select value={d.month} onChange={(e) => set({ month: e.target.value })}>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={String(i + 1)}>
                {i + 1}월
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="admin-row">
        <Field label="재료(한국어)" hint="예: 종이에 아크릴, 오일파스텔">
          <input value={d.mediumKo} onChange={(e) => set({ mediumKo: e.target.value })} required />
        </Field>
        <Field label="재료(영어)" hint="예: Acrylic and oil pastel on paper">
          <input value={d.mediumEn} onChange={(e) => set({ mediumEn: e.target.value })} required />
        </Field>
      </div>
      <Field label="크기">
        <select value={d.sizeMode} onChange={(e) => set({ sizeMode: e.target.value as SizeMode })}>
          <option value="p8">8절 세로 (39.4 × 27.2 cm)</option>
          <option value="l8">8절 가로 (27.2 × 39.4 cm)</option>
          <option value="cm">직접 cm 적기</option>
          <option value="var">가변 크기</option>
          <option value="free">직접 문장으로 적기</option>
        </select>
      </Field>
      {d.sizeMode === "cm" && (
        <div className="admin-row">
          <Field label="세로(cm)">
            <input value={d.h} onChange={(e) => set({ h: e.target.value })} pattern="\d+(\.\d+)?" inputMode="decimal" required />
          </Field>
          <Field label="가로(cm)">
            <input value={d.w} onChange={(e) => set({ w: e.target.value })} pattern="\d+(\.\d+)?" inputMode="decimal" required />
          </Field>
        </div>
      )}
      {d.sizeMode === "free" && (
        <div className="admin-row">
          <Field label="크기(한국어)">
            <input value={d.sizeKo} onChange={(e) => set({ sizeKo: e.target.value })} required />
          </Field>
          <Field label="크기(영어)">
            <input value={d.sizeEn} onChange={(e) => set({ sizeEn: e.target.value })} required />
          </Field>
        </div>
      )}
      <div className="admin-row">
        <Field label="설명(한국어, 없어도 돼요)">
          <textarea value={d.descKo} onChange={(e) => set({ descKo: e.target.value })} rows={4} />
        </Field>
        <Field label="설명(영어)">
          <textarea value={d.descEn} onChange={(e) => set({ descEn: e.target.value })} rows={4} />
        </Field>
      </div>
      <Field label="링크(없어도 돼요)" hint="/deleteseoul 처럼 이 사이트 주소나 https:// 주소">
        <input value={d.link} onChange={(e) => set({ link: e.target.value })} />
      </Field>
      <div className="admin-row">
        <Field label="함께 만든 사람(한국어, 없어도 돼요)" hint="캡션의 재료·크기 다음 줄에 나와요. 예: 음악: 백진성">
          <input value={d.creditKo} onChange={(e) => set({ creditKo: e.target.value })} />
        </Field>
        <Field label="함께 만든 사람(영어)">
          <input value={d.creditEn} onChange={(e) => set({ creditEn: e.target.value })} />
        </Field>
      </div>
      </div>
    </div>
  );
}
