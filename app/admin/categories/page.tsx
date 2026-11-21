"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import AdminNav from "@/components/admin/AdminNav";
import LoadingSpinner from "@/components/ui/LoadingSpinner";

type Category = { id: string; name: string; slug: string; is_active: boolean };
type Counts = Record<string, { approved: number; pending: number; rejected: number }>;

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [counts, setCounts] = useState<Counts>({});
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState("");
  // Category the admin is in the middle of deleting, plus what they have typed to confirm.
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);

  async function authHeaders() {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      "Content-Type": "application/json",
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  }

  async function load() {
    setLoading(true);
    const { data } = await supabase.from("categories").select("id,name,slug,is_active").order("name");
    const cats = (data || []) as Category[];
    setCategories(cats);
    const countFor = async (slug: string, status: string) => {
      const { count } = await supabase.from("generated_images").select("id", { count: "exact", head: true }).eq("category_slug", slug).eq("status", status);
      return count || 0;
    };
    const rows = await Promise.all(
      cats.map(async (c) => [c.slug, await countFor(c.slug, "approved"), await countFor(c.slug, "pending_review"), await countFor(c.slug, "rejected")] as const)
    );
    const next: Counts = {};
    for (const [slug, approved, pending, rejected] of rows) next[slug] = { approved, pending, rejected };
    setCounts(next);
    setLoading(false);
  }

  useEffect(() => { load(); }, []);

  async function addCategory() {
    if (!newName.trim()) return;
    setAdding(true);
    setMsg("");
    const res = await fetch("/api/admin/categories", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ name: newName }) });
    const body = await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }));
    setAdding(false);
    if (!body.success) { setMsg(body.error || "Could not add the category."); return; }
    setMsg(`Added "${body.category.name}".`);
    setNewName("");
    await load();
  }

  async function deleteCategory(withImages: boolean) {
    if (!deleting) return;
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/admin/categories", {
      method: "DELETE",
      headers: await authHeaders(),
      body: JSON.stringify({ slug: deleting.slug, deleteImages: withImages, confirmName: confirmText }),
    });
    const body = await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }));
    setBusy(false);
    if (!body.success) { setMsg(body.error || "Could not delete the category."); return; }
    setMsg(`Deleted "${deleting.name}"` + (body.deletedImages ? ` and ${body.deletedImages} picture${body.deletedImages === 1 ? "" : "s"}.` : "."));
    setDeleting(null);
    setConfirmText("");
    await load();
  }

  const total = (slug: string) => { const c = counts[slug]; return c ? c.approved + c.pending + c.rejected : 0; };

  return (
    <main className="min-h-screen bg-zinc-950 px-6 py-16 text-white">
      <div className="mx-auto max-w-4xl">
        <AdminNav />
        <h1 className="text-5xl font-black">Categories</h1>
        <p className="mt-2 text-zinc-400">Add a new category, or delete one you no longer want.</p>

        {/* Add */}
        <div className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
          <label htmlFor="new-category" className="text-xs font-bold uppercase tracking-wider text-zinc-500">New category name</label>
          <div className="mt-2 flex flex-wrap gap-3">
            <input
              id="new-category"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") addCategory(); }}
              placeholder="e.g. Sneakers and Shoes"
              className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-base text-white focus:border-amber-400 focus:outline-none"
            />
            <button onClick={addCategory} disabled={adding || !newName.trim()} className="rounded-xl bg-amber-400 px-6 py-3 text-base font-black text-black disabled:opacity-50">
              {adding ? "Adding..." : "Add Category"}
            </button>
          </div>
        </div>

        {msg && <p className="mt-4 font-bold text-amber-300">{msg}</p>}

        {/* List */}
        {loading ? (
          <LoadingSpinner message="Loading categories..." />
        ) : (
          <ul className="mt-6 divide-y divide-zinc-800 rounded-2xl border border-zinc-800 bg-zinc-900">
            {categories.map((c) => {
              const k = counts[c.slug];
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0">
                    <p className="truncate text-lg font-black">{c.name}</p>
                    <p className="text-xs text-zinc-500">
                      {k ? `${k.approved} approved · ${k.pending} waiting · ${k.rejected} rejected` : "…"}
                    </p>
                  </div>
                  <button
                    onClick={() => { setDeleting(c); setConfirmText(""); setMsg(""); }}
                    className="rounded-lg border border-red-600 px-4 py-2 text-sm font-black text-red-400 hover:bg-red-600 hover:text-white"
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Delete confirmation */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-6">
            <h2 className="text-2xl font-black">Delete “{deleting.name}”?</h2>
            {total(deleting.slug) === 0 ? (
              <p className="mt-3 text-zinc-300">This category has no pictures. It will just be removed.</p>
            ) : (
              <>
                <p className="mt-3 text-zinc-300">
                  It has <b>{total(deleting.slug)}</b> picture{total(deleting.slug) === 1 ? "" : "s"} ({counts[deleting.slug]?.approved ?? 0} approved, {counts[deleting.slug]?.pending ?? 0} waiting, {counts[deleting.slug]?.rejected ?? 0} rejected).
                  Deleting the category <b className="text-red-400">permanently deletes all of them</b> and their stored files. This cannot be undone.
                </p>
                <label htmlFor="confirm-name" className="mt-4 block text-xs font-bold uppercase tracking-wider text-zinc-500">Type “{deleting.name}” to confirm</label>
                <input
                  id="confirm-name"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-base text-white focus:border-red-500 focus:outline-none"
                />
              </>
            )}
            {msg && <p className="mt-3 text-sm font-bold text-amber-300">{msg}</p>}
            <div className="mt-5 flex gap-3">
              <button onClick={() => { setDeleting(null); setConfirmText(""); }} disabled={busy} className="flex-1 rounded-xl border border-zinc-600 py-3 font-black">Cancel</button>
              <button
                onClick={() => deleteCategory(total(deleting.slug) > 0)}
                disabled={busy || (total(deleting.slug) > 0 && confirmText.trim() !== deleting.name)}
                className="flex-1 rounded-xl bg-red-600 py-3 font-black text-white disabled:opacity-40"
              >
                {busy ? "Deleting..." : total(deleting.slug) > 0 ? "Delete everything" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
