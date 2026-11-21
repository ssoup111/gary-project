import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/requireAdmin";

// Deleting a big category removes thousands of files, so allow a longer run.
export const maxDuration = 60;

const BUCKET = "jpix-generated";

function admin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Add a category. */
export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const db = admin();
  if (!db) return NextResponse.json({ success: false, error: "Supabase is not configured." }, { status: 500 });

  const { name } = await req.json().catch(() => ({ name: "" }));
  const cleanName = String(name || "").trim().replace(/\s+/g, " ");
  if (cleanName.length < 2 || cleanName.length > 60) {
    return NextResponse.json({ success: false, error: "Give the category a name between 2 and 60 characters." });
  }
  const slug = slugify(cleanName);
  if (!slug) return NextResponse.json({ success: false, error: "That name has no usable letters or numbers." });

  const { data: existing } = await db.from("categories").select("id,name").or(`slug.eq.${slug},name.ilike.${cleanName.replace(/[,()]/g, " ")}`).limit(1);
  if (existing && existing.length > 0) {
    return NextResponse.json({ success: false, error: `A category like that already exists (${existing[0].name}).` });
  }

  const { data: last } = await db.from("categories").select("sort_order").order("sort_order", { ascending: false }).limit(1);
  const sortOrder = (last?.[0]?.sort_order ?? 0) + 1;

  const { data, error } = await db
    .from("categories")
    .insert({ name: cleanName, slug, is_active: true, sort_order: sortOrder })
    .select("id,name,slug")
    .single();
  if (error) return NextResponse.json({ success: false, error: error.message });
  return NextResponse.json({ success: true, category: data });
}

/**
 * Delete a category.
 *  - Empty category: deleted.
 *  - Has pictures: refused unless deleteImages is true AND confirmName matches
 *    the category name exactly. Pictures that were ever ordered block the delete.
 */
export async function DELETE(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const db = admin();
  if (!db) return NextResponse.json({ success: false, error: "Supabase is not configured." }, { status: 500 });

  const { slug, deleteImages, confirmName } = await req.json().catch(() => ({}));
  if (!slug) return NextResponse.json({ success: false, error: "Missing category." });

  const { data: cat } = await db.from("categories").select("id,name,slug").eq("slug", slug).maybeSingle();
  if (!cat) return NextResponse.json({ success: false, error: "Category not found." });

  const { count: imageCount } = await db.from("generated_images").select("id", { count: "exact", head: true }).eq("category_slug", slug);
  const total = imageCount || 0;

  if (total > 0) {
    if (!deleteImages || String(confirmName || "").trim() !== cat.name) {
      return NextResponse.json({
        success: false,
        needsConfirm: true,
        imageCount: total,
        error: `"${cat.name}" still has ${total} picture${total === 1 ? "" : "s"}. Type its name to delete the category and all its pictures.`,
      });
    }

    // Never delete a picture a customer has already ordered.
    const ids: string[] = [];
    const urls: string[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from("generated_images").select("id,image_url").eq("category_slug", slug).range(from, from + 999);
      if (!data?.length) break;
      data.forEach((r) => { ids.push(r.id); if (r.image_url) urls.push(r.image_url); });
      if (data.length < 1000) break;
    }
    let ordered = 0;
    for (let i = 0; i < ids.length; i += 200) {
      const { count } = await db.from("order_items").select("id", { count: "exact", head: true }).in("generated_image_id", ids.slice(i, i + 200));
      ordered += count || 0;
    }
    if (ordered > 0) {
      return NextResponse.json({ success: false, error: `${ordered} picture${ordered === 1 ? " in this category was" : "s in this category were"} already ordered, so the category can't be deleted. Move those pictures to another category first.` });
    }

    // Stored files first (only ones in our own bucket), then the rows.
    const marker = `/object/public/${BUCKET}/`;
    const paths = urls
      .map((u) => { const i = u.indexOf(marker); return i === -1 ? null : decodeURIComponent(u.slice(i + marker.length).split("?")[0]); })
      .filter((p): p is string => !!p);
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await db.storage.from(BUCKET).remove(paths.slice(i, i + 100));
      if (error) return NextResponse.json({ success: false, error: `Could not delete stored files: ${error.message}` });
    }
    const { error: rowErr } = await db.from("generated_images").delete().eq("category_slug", slug);
    if (rowErr) return NextResponse.json({ success: false, error: rowErr.message });
  }

  const { error } = await db.from("categories").delete().eq("id", cat.id);
  if (error) return NextResponse.json({ success: false, error: error.message });
  return NextResponse.json({ success: true, deletedImages: total });
}
