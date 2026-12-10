import { db } from "./db";
import { getSupabaseClient } from "./supabase";

const artifactDataCache = new Map<string, string>();

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read image"));
    reader.readAsDataURL(blob);
  });
}

async function computeSha256(blob: Blob): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const buffer = await blob.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fallback if crypto.subtle is unavailable (e.g. non-secure context)
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Save an image File/Blob to IndexedDB `artifacts` table and return its `artifact://<sha256>` URL.
 */
export async function saveImageToArtifacts(
  file: Blob,
  noteId: number = 0
): Promise<{ sha256: string; dataUrl: string; artifactUrl: string }> {
  const [sha256, dataUrl] = await Promise.all([
    computeSha256(file),
    readBlobAsDataUrl(file),
  ]);

  artifactDataCache.set(sha256, dataUrl);

  const existing = await db.artifacts.where("sha256").equals(sha256).first();
  if (!existing) {
    await db.artifacts.add({
      sha256,
      mime_type: file.type || "image/png",
      data: dataUrl,
      note_id: noteId,
    });
  }

  return {
    sha256,
    dataUrl,
    artifactUrl: `artifact://${sha256}`,
  };
}

/**
 * Resolve an `artifact://<sha256>` URL from IndexedDB (with in-memory caching).
 */
export async function resolveArtifactUrl(src: string): Promise<string> {
  if (!src.startsWith("artifact://")) return src;
  const sha256 = src.slice("artifact://".length);
  const cached = artifactDataCache.get(sha256);
  if (cached) return cached;

  const record = await db.artifacts.where("sha256").equals(sha256).first();
  if (record?.data) {
    artifactDataCache.set(sha256, record.data);
    return record.data;
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    const { data: art } = await supabase
      .from("artifacts")
      .select("storage_path")
      .eq("sha256", sha256)
      .limit(1)
      .maybeSingle();
    if (art?.storage_path) {
      const { data: pub } = supabase.storage
        .from("note-images")
        .getPublicUrl(art.storage_path);
      if (pub?.publicUrl) {
        artifactDataCache.set(sha256, pub.publicUrl);
        return pub.publicUrl;
      }
    }
  }
  return src;
}
