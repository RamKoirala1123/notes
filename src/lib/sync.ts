import { db } from "./db";
import { getSupabaseClient } from "./supabase";
import { Note, Todo, TodoList } from "./types";

function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isNewer(a?: string, b?: string): boolean {
  if (!a) return false;
  if (!b) return true;
  return new Date(a).getTime() > new Date(b).getTime();
}

export interface SyncResult {
  ok: boolean;
  message: string;
  pulledNotes?: number;
  pushedNotes?: number;
}

let activeSyncPromise: Promise<SyncResult> | null = null;

export async function syncWithSupabase(): Promise<SyncResult> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }
  activeSyncPromise = runSyncWithSupabase().finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

async function runSyncWithSupabase(): Promise<SyncResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, message: "Supabase is not configured (.env.local missing)" };
  }

  const { data: userData, error: authError } = await supabase.auth.getUser();
  if (authError || !userData.user) {
    return { ok: false, message: "Not signed in" };
  }

  const userId = userData.user.id;
  let pulledNotes = 0;
  let pushedNotes = 0;

  try {
    // 1. Ensure all local records have sync_id
    const localLists = await db.todoLists.toArray();
    for (const list of localLists) {
      if (!list.sync_id && list.id) {
        const sync_id = newUuid();
        await db.todoLists.update(list.id, { sync_id });
        list.sync_id = sync_id;
      }
    }

    const localNotes = await db.notes.toArray();
    for (const note of localNotes) {
      if (!note.sync_id && note.id) {
        const sync_id = newUuid();
        await db.notes.update(note.id, { sync_id });
        note.sync_id = sync_id;
      }
    }

    const localTodos = await db.todos.toArray();
    for (const todo of localTodos) {
      if (!todo.sync_id && todo.id) {
        const sync_id = newUuid();
        await db.todos.update(todo.id, { sync_id });
        todo.sync_id = sync_id;
      }
    }

    // 2. Sync Todo Lists
    const { data: remoteLists, error: listsErr } = await supabase
      .from("todo_lists")
      .select("*")
      .eq("user_id", userId);
    if (listsErr) throw listsErr;

    if (remoteLists && remoteLists.length > 0 && typeof window !== "undefined") {
      localStorage.setItem("mynotes_seeded", "true");
    }

    const remoteListMap = new Map((remoteLists || []).map((r: any) => [r.id as string, r]));
    const localListBySync = new Map(localLists.map((l) => [l.sync_id!, l]));

    for (const r of remoteLists || []) {
      const local = localListBySync.get(r.id);
      if (r.deleted_at) {
        if (local?.id) await db.todoLists.delete(local.id);
        continue;
      }
      if (!local) {
        const id = await db.todoLists.add({
          sync_id: r.id,
          title: r.title,
          color: r.color || undefined,
          icon: r.icon || undefined,
          created_at: r.created_at,
          updated_at: r.updated_at,
        });
        localListBySync.set(r.id, { ...r, id, sync_id: r.id });
      } else if (isNewer(r.updated_at, local.updated_at) && local.id) {
        await db.todoLists.update(local.id, {
          title: r.title,
          color: r.color || undefined,
          icon: r.icon || undefined,
          updated_at: r.updated_at,
        });
      }
    }

    for (const local of localLists) {
      if (!local.sync_id) continue;
      const remote = remoteListMap.get(local.sync_id);
      if (!remote || isNewer(local.updated_at, remote.updated_at)) {
        await supabase.from("todo_lists").upsert({
          id: local.sync_id,
          user_id: userId,
          title: local.title,
          color: local.color ?? null,
          icon: local.icon ?? null,
          created_at: local.created_at,
          updated_at: local.updated_at,
          deleted_at: local.deleted_at ?? null,
        });
      }
    }

    // Refresh list lookup maps
    const refreshedLists = await db.todoLists.toArray();
    const listIdToSync = new Map(refreshedLists.map((l) => [l.id!, l.sync_id!]));
    const listSyncToId = new Map(refreshedLists.map((l) => [l.sync_id!, l.id!]));

    // 3. Sync Notes
    const { data: remoteNotes, error: notesErr } = await supabase
      .from("notes")
      .select("*")
      .eq("user_id", userId);
    if (notesErr) throw notesErr;

    if (remoteNotes && remoteNotes.length > 0 && typeof window !== "undefined") {
      localStorage.setItem("mynotes_seeded", "true");
    }

    const remoteNoteMap = new Map((remoteNotes || []).map((r: any) => [r.id as string, r]));
    const localNoteBySync = new Map(localNotes.map((n) => [n.sync_id!, n]));

    for (const r of remoteNotes || []) {
      const local = localNoteBySync.get(r.id);
      if (r.deleted_at) {
        if (local?.id) await db.notes.delete(local.id);
        continue;
      }
      if (!local) {
        const id = await db.notes.add({
          sync_id: r.id,
          slug: r.slug,
          title: r.title,
          content: r.content,
          tags: r.tags || [],
          folder: r.folder || undefined,
          is_published: Boolean(r.is_published),
          published_at: r.published_at || undefined,
          created_at: r.created_at,
          updated_at: r.updated_at,
        });
        localNoteBySync.set(r.id, { ...r, id, sync_id: r.id });
        pulledNotes++;
      } else if (isNewer(r.updated_at, local.updated_at) && local.id) {
        await db.notes.update(local.id, {
          slug: r.slug,
          title: r.title,
          content: r.content,
          tags: r.tags || [],
          folder: r.folder || undefined,
          is_published: Boolean(r.is_published),
          published_at: r.published_at || undefined,
          updated_at: r.updated_at,
        });
        pulledNotes++;
      }
    }

    for (const local of localNotes) {
      if (!local.sync_id) continue;
      const remote = remoteNoteMap.get(local.sync_id);
      if (!remote || isNewer(local.updated_at, remote.updated_at)) {
        await supabase.from("notes").upsert({
          id: local.sync_id,
          user_id: userId,
          slug: local.slug,
          title: local.title,
          content: local.content,
          tags: local.tags || [],
          folder: local.folder ?? null,
          is_published: local.is_published,
          published_at: local.published_at ?? null,
          created_at: local.created_at,
          updated_at: local.updated_at,
          deleted_at: local.deleted_at ?? null,
        });
        pushedNotes++;
      }
    }

    // Refresh note lookup maps
    const refreshedNotes = await db.notes.toArray();
    const noteIdToSync = new Map(refreshedNotes.map((n) => [n.id!, n.sync_id!]));
    const noteSyncToId = new Map(refreshedNotes.map((n) => [n.sync_id!, n.id!]));

    // 4. Sync Todos
    const { data: remoteTodos, error: todosErr } = await supabase
      .from("todos")
      .select("*")
      .eq("user_id", userId);
    if (todosErr) throw todosErr;

    const remoteTodoMap = new Map((remoteTodos || []).map((r: any) => [r.id as string, r]));
    const localTodoBySync = new Map(localTodos.map((t) => [t.sync_id!, t]));

    for (const r of remoteTodos || []) {
      const local = localTodoBySync.get(r.id);
      if (r.deleted_at) {
        if (local?.id) await db.todos.delete(local.id);
        continue;
      }
      const mappedListId = r.list_sync_id ? listSyncToId.get(r.list_sync_id) : undefined;
      const mappedNoteId = r.source_note_sync_id ? noteSyncToId.get(r.source_note_sync_id) : undefined;

      if (!local) {
        await db.todos.add({
          sync_id: r.id,
          list_id: mappedListId,
          title: r.title,
          description: r.description || undefined,
          completed: Boolean(r.completed),
          priority: r.priority || "medium",
          due_date: r.due_date || undefined,
          tags: r.tags || [],
          order: r.sort_order ?? 0,
          source_note_id: mappedNoteId,
          source_task_index: r.source_task_index ?? undefined,
          created_at: r.created_at,
          updated_at: r.updated_at,
        });
      } else if (isNewer(r.updated_at, local.updated_at) && local.id) {
        await db.todos.update(local.id, {
          list_id: mappedListId,
          title: r.title,
          description: r.description || undefined,
          completed: Boolean(r.completed),
          priority: r.priority || "medium",
          due_date: r.due_date || undefined,
          tags: r.tags || [],
          order: r.sort_order ?? 0,
          source_note_id: mappedNoteId,
          source_task_index: r.source_task_index ?? undefined,
          updated_at: r.updated_at,
        });
      }
    }

    for (const local of localTodos) {
      if (!local.sync_id) continue;
      const remote = remoteTodoMap.get(local.sync_id);
      if (!remote || isNewer(local.updated_at, remote.updated_at)) {
        await supabase.from("todos").upsert({
          id: local.sync_id,
          user_id: userId,
          list_sync_id: local.list_id ? listIdToSync.get(local.list_id) ?? null : null,
          title: local.title,
          description: local.description ?? null,
          completed: local.completed,
          priority: local.priority,
          due_date: local.due_date ?? null,
          tags: local.tags || [],
          sort_order: local.order ?? 0,
          source_note_sync_id: local.source_note_id
            ? noteIdToSync.get(local.source_note_id) ?? null
            : null,
          source_task_index: local.source_task_index ?? null,
          created_at: local.created_at,
          updated_at: local.updated_at,
          deleted_at: local.deleted_at ?? null,
        });
      }
    }

    // 5. Sync local image artifacts to Supabase Storage
    const localArtifacts = await db.artifacts.toArray();
    for (const art of localArtifacts) {
      const storagePath = `${userId}/${art.sha256}`;
      const { data: existingArt } = await supabase
        .from("artifacts")
        .select("sha256")
        .eq("user_id", userId)
        .eq("sha256", art.sha256)
        .maybeSingle();

      if (!existingArt && art.data.startsWith("data:")) {
        const res = await fetch(art.data);
        const blob = await res.blob();
        const { error: uploadErr } = await supabase.storage
          .from("note-images")
          .upload(storagePath, blob, { contentType: art.mime_type, upsert: true });
        if (!uploadErr) {
          await supabase.from("artifacts").upsert({
            sha256: art.sha256,
            user_id: userId,
            mime_type: art.mime_type,
            storage_path: storagePath,
          });
        }
      }
    }

    return {
      ok: true,
      message: "Synced with Supabase",
      pulledNotes,
      pushedNotes,
    };
  } catch (err: any) {
    console.error("Supabase sync error:", err);
    return {
      ok: false,
      message: err?.message || "Sync failed",
    };
  }
}

export async function deleteRemoteRecord(
  table: "notes" | "todos" | "todo_lists",
  syncId?: string
): Promise<void> {
  if (!syncId) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;

  const now = new Date().toISOString();
  await supabase
    .from(table)
    .update({ deleted_at: now, updated_at: now })
    .eq("id", syncId)
    .eq("user_id", data.user.id);
}

export async function pushPublishedNoteToSupabase(note: Note): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;

  let syncId = note.sync_id;
  if (!syncId && note.id) {
    syncId = newUuid();
    await db.notes.update(note.id, { sync_id: syncId });
  }
  if (!syncId) return;

  await supabase.from("notes").upsert({
    id: syncId,
    user_id: data.user.id,
    slug: note.slug,
    title: note.title,
    content: note.content,
    tags: note.tags || [],
    folder: note.folder ?? null,
    is_published: note.is_published,
    published_at: note.published_at ?? null,
    created_at: note.created_at,
    updated_at: note.updated_at,
    deleted_at: note.deleted_at ?? null,
  });
}
