"use client";

import React, { useState, useEffect, useRef } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, ensureSeeded } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/supabase";
import { deleteRemoteRecord, pushPublishedNoteToSupabase, syncWithSupabase } from "@/lib/sync";
import { Note, TodoList } from "@/lib/types";
import { generateSlug, generateUniqueSlug, formatNoteToMarkdown, downloadFile } from "@/lib/markdown";
import { Sidebar } from "@/components/Sidebar";
import { NoteEditor } from "@/components/NoteEditor";
import { TodoWorkspace } from "@/components/TodoWorkspace";
import { PublishModal } from "@/components/PublishModal";
import { ImportModal } from "@/components/ImportModal";
import { SettingsModal } from "@/components/SettingsModal";
import { QuickSearchModal } from "@/components/QuickSearchModal";
import { TagWorkspace } from "@/components/TagWorkspace";
import { AuthGate } from "@/components/AuthGate";
import { Menu, Sparkles, FileText, CheckSquare, Search, Tag, X } from "lucide-react";

export default function HomePage() {
  return (
    <AuthGate>
      <HomePageContent />
    </AuthGate>
  );
}

function HomePageContent() {
  const [activeView, setActiveView] = useState<"notes" | "todos" | "tags">("notes");
  const [tabs, setTabs] = useState<{ ids: number[]; active: number | null } | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const [editorViewMode, setEditorViewMode] = useState<"split" | "edit">("split");

  // Modals state
  const [publishModalNote, setPublishModalNote] = useState<Note | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isQuickSearchOpen, setIsQuickSearchOpen] = useState(false);
  const isDialogOpen = isQuickSearchOpen || isSettingsOpen || isImportOpen || !!publishModalNote;
  const taskTitleRef = useRef<HTMLInputElement>(null);
  const saveEditorRef = useRef<(() => void) | null>(null);

  // Toast feedback state
  const [toast, setToast] = useState<string | null>(null);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = (message: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast(message);
    toastTimeoutRef.current = setTimeout(() => {
      setToast(null);
    }, 2200);
  };

  // Seed DB on mount if empty, and sync with Supabase when signed in
  useEffect(() => {
    ensureSeeded();
    if (!isSupabaseConfigured) return;
    void syncWithSupabase();
    const onFocus = () => {
      void syncWithSupabase();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Fetch live notes, todos & todoLists from IndexedDB
  const notes = useLiveQuery(() => db.notes.orderBy("updated_at").reverse().toArray(), []) || [];
  const todos = useLiveQuery(() => db.todos.orderBy("updated_at").reverse().toArray(), []) || [];
  const todoLists = useLiveQuery(() => db.todoLists.orderBy("updated_at").reverse().toArray(), []) || [];

  const [todoTabs, setTodoTabs] = useState<{ ids: number[]; active: number | null } | null>(null);
  const activeTodoListId = todoTabs?.active ?? null;

  const openTodoList = (id: number) => {
    setTodoTabs((current) => ({
      ids: Array.from(new Set([...(current?.ids ?? []), id])),
      active: id,
    }));
  };

  const closeTodoTab = (id: number) => {
    setTodoTabs((current) => {
      if (!current) return current;
      const index = current.ids.indexOf(id);
      const ids = current.ids.filter((tabId) => tabId !== id);
      const active =
        current.active === id ? ids[Math.min(index, ids.length - 1)] ?? null : current.active;
      return { ids, active };
    });
  };

  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setEditorViewMode("edit");
  }, []);

  useEffect(() => {
    const firstId = notes[0]?.id;
    if (firstId) setTabs(current => current ?? { ids: [firstId], active: firstId });
  }, [notes]);

  const openNotes = (ids: number[]) => {
    if (!ids.length) return;
    setTabs(current => ({
      ids: Array.from(new Set([...(current?.ids ?? []), ...ids])),
      active: ids[ids.length - 1],
    }));
    setActiveView("notes");
    setIsMobileOpen(false);
  };

  const closeTab = (id: number) => {
    setTabs(current => {
      if (!current) return current;
      const index = current.ids.indexOf(id);
      const ids = current.ids.filter(tabId => tabId !== id);
      const active = current.active === id ? ids[Math.min(index, ids.length - 1)] ?? null : current.active;
      return { ids, active };
    });
  };

  const activeNoteId = tabs?.active ?? null;
  const openTabs = (tabs?.ids ?? []).flatMap(id => notes.find(note => note.id === id) ?? []);
  const activeTabButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeTabButton.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeNoteId, activeView]);

  // Set initial open todo list tabs
  useEffect(() => {
    const validIds = todoLists.map((l) => l.id).filter((id): id is number => Boolean(id));
    if (validIds.length > 0) {
      setTodoTabs((current) => current ?? { ids: validIds, active: validIds[0] });
    }
  }, [todoLists]);

  const activeNote = notes.find((n) => n.id === activeNoteId);
  const pendingTodosCount = todos.filter((t) => !t.completed).length;

  // Folders state
  const defaultFolders = ["Work", "Home"];
  const [customFolders, setCustomFolders] = useState<string[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("mynotes_folders");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch {}
    }
    return defaultFolders;
  });

  const allFolderNames = Array.from(
    new Set([
      ...customFolders,
      ...notes.map((n) => n.folder).filter((f): f is string => Boolean(f && f.trim())),
    ])
  ).sort();

  const handleCreateFolder = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!customFolders.includes(trimmed)) {
      const updated = [...customFolders, trimmed];
      setCustomFolders(updated);
      try {
        localStorage.setItem("mynotes_folders", JSON.stringify(updated));
      } catch {}
    }
    showToast(`Folder "${trimmed}" created!`);
  };

  const handleDeleteFolder = async (folderName: string) => {
    if (confirm(`Delete folder "${folderName}"? Notes inside will become unfiled.`)) {
      const notesInFolder = notes.filter((n) => n.folder === folderName);
      for (const note of notesInFolder) {
        if (note.id) {
          await db.notes.update(note.id, { folder: undefined });
        }
      }
      const updated = customFolders.filter((f) => f !== folderName);
      setCustomFolders(updated);
      try {
        localStorage.setItem("mynotes_folders", JSON.stringify(updated));
      } catch {}
      showToast(`Folder "${folderName}" deleted`);
    }
  };

  const handleMoveNotesToFolder = async (noteIds: number[], folder: string | undefined) => {
    await db.notes.where("id").anyOf(noteIds).modify({
      folder: folder || undefined,
      updated_at: new Date().toISOString(),
    });
    showToast(folder ? `Moved to "${folder}"` : "Removed from folder");
  };

  const handleCreateNewNote = async (customTitle?: string, folder?: string) => {
    try {
      const allNotes = await db.notes.toArray();
      const existingSlugs = allNotes.map((n) => n.slug);
      const count = allNotes.length + 1;
      const title = customTitle?.trim() || `Untitled Note ${count}`;
      const slug = generateUniqueSlug(title, existingSlugs);

      const newNote: Omit<Note, "id"> = {
        title,
        slug,
        content: editorViewMode === "edit" ? "" : `# ${title}\n\nStart writing markdown content here...`,
        tags: ["new"],
        folder: folder || undefined,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        is_published: false,
      };

      const id = await db.notes.add(newNote);
      openNotes([id]);
      showToast(folder ? `New note in "${folder}"! (Alt+N)` : "New note created! (Alt+N)");
    } catch (err) {
      console.error("Failed to create note:", err);
      showToast("Error creating note. Please try again.");
    }
  };

  const handleCreateTodoList = async (title: string): Promise<number | void> => {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      const id = await db.todoLists.add({
        title: trimmed,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      showToast(`Todo list "${trimmed}" created!`);
      openTodoList(id);
      return id;
    } catch (err) {
      console.error("Failed to create todo list:", err);
      showToast("Failed to create todo list.");
    }
  };

  const handleDeleteTodoList = async (id: number) => {
    const target = todoLists.find((l) => l.id === id);
    const listTitle = target ? target.title : "this list";
    if (confirm(`Delete todo list "${listTitle}" and all its tasks?`)) {
      try {
        const tasksToDelete = todos.filter((t) => t.list_id === id);
        await db.todoLists.delete(id);
        if (target?.sync_id) {
          void deleteRemoteRecord("todo_lists", target.sync_id);
        }
        const taskIds = tasksToDelete.map((t) => t.id!).filter(Boolean);
        if (taskIds.length > 0) {
          await db.todos.bulkDelete(taskIds);
          for (const task of tasksToDelete) {
            if (task.sync_id) void deleteRemoteRecord("todos", task.sync_id);
          }
        }
        closeTodoTab(id);
        showToast(`Todo list "${listTitle}" deleted.`);
      } catch (err) {
        console.error("Failed to delete todo list:", err);
        showToast("Failed to delete todo list.");
      }
    }
  };

  const handleRenameTodoList = async (id: number, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    try {
      await db.todoLists.update(id, {
        title: trimmed,
        updated_at: new Date().toISOString(),
      });
      showToast(`Renamed list to "${trimmed}"`);
    } catch (err) {
      console.error("Failed to rename todo list:", err);
    }
  };

  const toggleEditorMode = () => {
    setActiveView("notes");
    setEditorViewMode(current => current === "split" ? "edit" : "split");
  };

  // Global Keyboard Shortcuts (⌘K, /, ⌘N, ⌘S, ⌘P)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isModifier = e.metaKey || e.ctrlKey;

      // 1. Quick Search: ⌘ + K / Ctrl + K
      if (isModifier && (e.key.toLowerCase() === "k" || e.code === "KeyK")) {
        e.preventDefault();
        setIsQuickSearchOpen((prev) => !prev);
        return;
      }

      // 1b. Quick Search: / (when not focused on editable fields)
      if (e.key === "/" && !isModifier && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const isInput =
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable ||
            target.closest("[contenteditable='true']"));

        if (!isInput) {
          e.preventDefault();
          setIsQuickSearchOpen(true);
          return;
        }
      }

      // Alt+N and Ctrl+Alt+N work in browsers that reserve Ctrl/Cmd+N for a new window.
      if (!e.shiftKey && (isModifier || e.altKey) && (e.key.toLowerCase() === "n" || e.code === "KeyN")) {
        e.preventDefault();
        if (isDialogOpen || e.repeat) return;
        if (activeView === "todos") {
          setIsMobileOpen(false);
          taskTitleRef.current?.focus();
        } else {
          handleCreateNewNote();
        }
        return;
      }

      // Alt+W and Ctrl+Alt+W close the active tab (Note tab or Todo list tab).
      // (Browsers reserve Ctrl/Cmd+W in regular tabs, while it works in PWA standalone mode.)
      if (!e.shiftKey && (isModifier || e.altKey) && (e.key.toLowerCase() === "w" || e.code === "KeyW")) {
        e.preventDefault();
        if (isDialogOpen || e.repeat) return;
        if (activeView === "todos") {
          if (activeTodoListId !== null) {
            closeTodoTab(activeTodoListId);
          }
        } else if (activeView === "tags") {
          setActiveView("notes");
        } else if (activeNoteId !== null) {
          closeTab(activeNoteId);
        }
        return;
      }

      // 3. Save Note: ⌘ + S / Ctrl + S (Global preventDefault & fallback)
      if (isModifier && (e.key.toLowerCase() === "s" || e.code === "KeyS")) {
        e.preventDefault();
        if (activeView === "todos") {
          showToast("Todos are saved automatically");
        } else if (!activeNote) {
          showToast("No active note to save");
        }
        return;
      }

      // Switch between formatted editing and Markdown with live preview.
      if (isModifier && (e.key.toLowerCase() === "p" || e.code === "KeyP")) {
        e.preventDefault();
        e.stopPropagation();
        if (!isDialogOpen && !e.repeat) toggleEditorMode();
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [notes, activeNote, activeNoteId, activeTodoListId, activeView, isDialogOpen, editorViewMode]);

  const handleSaveNote = async (updatedNote: Note) => {
    if (updatedNote.id) {
      const { title, slug, content, tags, folder, updated_at } = updatedNote;
      await db.notes.update(updatedNote.id, { title, slug, content, tags, folder, updated_at });
      if (isSupabaseConfigured) {
        void syncWithSupabase();
      }
    }
  };

  const handleDeleteNote = async (id: number) => {
    if (confirm("Are you sure you want to delete this note?")) {
      const target = await db.notes.get(id);
      await db.notes.delete(id);
      closeTab(id);
      if (target?.sync_id) {
        void deleteRemoteRecord("notes", target.sync_id);
      }
    }
  };

  const handleTogglePublish = async (noteId: number, isPublished: boolean) => {
    const now = new Date().toISOString();
    const publishedAt = isPublished ? now : undefined;
    await db.notes.update(noteId, {
      is_published: isPublished,
      published_at: publishedAt,
      updated_at: now,
    });

    if (publishModalNote && publishModalNote.id === noteId) {
      setPublishModalNote({
        ...publishModalNote,
        is_published: isPublished,
        published_at: publishedAt,
        updated_at: now,
      });
    }

    const updated = await db.notes.get(noteId);
    if (updated) {
      await pushPublishedNoteToSupabase(updated);
    }
  };

  const handleBatchImport = async (importedNotes: Omit<Note, "id">[]) => {
    try {
      const allNotes = await db.notes.toArray();
      const existingSlugs = new Set(allNotes.map((n) => n.slug));
      const sanitized = importedNotes.map((n) => {
        let slug = n.slug;
        let counter = 1;
        while (existingSlugs.has(slug)) {
          counter++;
          slug = `${n.slug}-${counter}`;
        }
        existingSlugs.add(slug);
        return { ...n, slug };
      });
      await db.notes.bulkAdd(sanitized);
    } catch (err) {
      console.error("Failed to batch import notes:", err);
      showToast("Error importing notes.");
    }
  };

  const handleExportAll = () => {
    notes.forEach((note) => {
      const content = formatNoteToMarkdown(note);
      downloadFile(`${note.slug}.md`, content);
    });
  };

  const availableTags = Array.from(new Set(notes.flatMap((n) => n.tags))).sort();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-neutral-950 font-sans text-neutral-100">
      {/* Mobile Drawer Backdrop Overlay */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 z-30 bg-black/70 backdrop-blur-xs md:hidden transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Sidebar Component */}
      <Sidebar
        notes={notes}
        activeNoteId={activeNoteId}
        onSelectNote={(note) => {
          if (note.id) openNotes([note.id]);
        }}
        onOpenNotes={openNotes}
        onNewNote={(folder) => handleCreateNewNote(undefined, folder)}
        selectedTag={selectedTag}
        onSelectTag={setSelectedTag}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenQuickSearch={() => setIsQuickSearchOpen(true)}
        onOpenImport={() => setIsImportOpen(true)}
        onExportAll={handleExportAll}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onDeleteNote={handleDeleteNote}
        onMoveNotesToFolder={handleMoveNotesToFolder}
        isMobileOpen={isMobileOpen}
        onToggleMobile={() => setIsMobileOpen(!isMobileOpen)}
        activeView={activeView}
        onChangeView={setActiveView}
        pendingTodosCount={pendingTodosCount}
        folders={allFolderNames}
        onCreateFolder={handleCreateFolder}
        onDeleteFolder={handleDeleteFolder}
        todoLists={todoLists}
        activeTodoListId={activeTodoListId}
        onSelectTodoList={(id) => {
          openTodoList(id);
          setActiveView("todos");
          setIsMobileOpen(false);
        }}
        onCreateTodoList={handleCreateTodoList}
        onDeleteTodoList={handleDeleteTodoList}
        todos={todos}
      />

      {/* Main Workspace (Notes or Todos) */}
      <main className="flex-1 flex flex-col h-full overflow-hidden" onClick={event => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="/notes/"]');
        if (!link) return;
        const linkedNote = notes.find(note => `/notes/${note.slug}` === link.pathname);
        if (linkedNote?.id) {
          event.preventDefault();
          openNotes([linkedNote.id]);
        }
      }}>
        {/* Top-Level Mode Tab Switcher: Notes vs Todos */}
        <div className="h-10 px-4 bg-neutral-950 border-b border-white/[0.06] flex items-center justify-between shrink-0 select-none z-10">
          <div className="flex items-center gap-1.5">
            {/* Mobile Sidebar Toggle Button */}
            <button
              onClick={() => setIsMobileOpen(true)}
              className="md:hidden p-1.5 rounded-lg hover:bg-white/[0.08] text-neutral-400 hover:text-white mr-1"
              title="Open Sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Notes Tab */}
            <button
              onClick={() => setActiveView("notes")}
              className={`flex items-center gap-2 px-3 py-1 rounded-md text-xs font-medium transition-all ${
                activeView === "notes"
                  ? "bg-white/[0.1] text-white shadow-xs font-semibold"
                  : "text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.04]"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Notes</span>
              <span className="text-[10px] font-mono opacity-60">({notes.length})</span>
            </button>

            {/* Todos Tab */}
            <button
              onClick={() => setActiveView("todos")}
              className={`flex items-center gap-2 px-3 py-1 rounded-md text-xs font-medium transition-all ${
                activeView === "todos"
                  ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 shadow-xs font-semibold"
                  : "text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.04]"
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5 text-indigo-400" />
              <span>Todos</span>
              {pendingTodosCount > 0 ? (
                <span className="text-[10px] font-mono text-indigo-300 bg-indigo-500/30 px-1.5 py-0.2 rounded-full font-bold">
                  {pendingTodosCount}
                </span>
              ) : (
                <span className="text-[10px] font-mono opacity-60">({todos.length})</span>
              )}
            </button>

            {/* Tags Tab */}
            <button
              onClick={() => setActiveView("tags")}
              className={`flex items-center gap-2 px-3 py-1 rounded-md text-xs font-medium transition-all ${
                activeView === "tags"
                  ? "bg-amber-600/20 text-amber-300 border border-amber-500/30 shadow-xs font-semibold"
                  : "text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.04]"
              }`}
            >
              <Tag className="w-3.5 h-3.5 text-amber-400" />
              <span>Tags</span>
              <span className="text-[10px] font-mono opacity-60">
                ({new Set([...notes.flatMap((n) => n.tags || []), ...todos.flatMap((t) => t.tags || [])]).size})
              </span>
            </button>
          </div>

          {/* Quick Search Shortcut Trigger */}
          <button
            onClick={() => setIsQuickSearchOpen(true)}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] text-neutral-400 hover:text-neutral-200 bg-white/[0.03] border border-white/[0.06] hover:bg-white/[0.06] transition-colors"
            title="Quick Search (⌘K or /)"
          >
            <Search className="w-3 h-3 text-neutral-500" />
            <span>Search</span>
            <kbd className="px-1.5 py-0.2 rounded bg-neutral-900 border border-neutral-800 text-[10px] font-mono text-neutral-400">
              ⌘K
            </kbd>
          </button>
        </div>

        {activeView === "notes" && openTabs.length > 0 && (
          <nav aria-label="Open notes" className="flex shrink-0 overflow-x-auto border-b border-neutral-800 bg-neutral-950">
            {openTabs.map(note => (
              <div key={note.id} className={`group flex shrink-0 items-center border-r border-neutral-800 border-t-2 px-1 ${note.id === activeNoteId ? "border-t-indigo-400 bg-neutral-900 text-neutral-100" : "border-t-transparent text-neutral-400"}`}>
                <button ref={note.id === activeNoteId ? activeTabButton : undefined} aria-current={note.id === activeNoteId ? "page" : undefined}
                  onClick={() => openNotes([note.id!])} title={note.title}
                  className="flex items-center gap-2 px-2 py-2 text-xs">
                  <FileText size={13} /><span className="max-w-40 truncate">{note.title}</span>
                </button>
                <button aria-label={`Close ${note.title}`} onClick={() => closeTab(note.id!)}
                  className="rounded p-1 text-neutral-500 hover:bg-neutral-700 hover:text-white"><X size={12} /></button>
              </div>
            ))}
          </nav>
        )}

        {activeView === "todos" ? (
          <TodoWorkspace
            taskTitleRef={taskTitleRef}
            todos={todos}
            todoLists={todoLists}
            openTodoListIds={todoTabs?.ids}
            activeTodoListId={activeTodoListId}
            onSelectTodoList={openTodoList}
            onCloseTodoTab={closeTodoTab}
            onCreateTodoList={handleCreateTodoList}
            onDeleteTodoList={handleDeleteTodoList}
            onRenameTodoList={handleRenameTodoList}
            selectedTag={selectedTag}
            searchQuery={searchQuery}
            onSelectTag={setSelectedTag}
            onSwitchToNotes={() => setActiveView("notes")}
          />
        ) : activeView === "tags" ? (
          <TagWorkspace
            notes={notes}
            todos={todos}
            todoLists={todoLists}
            selectedTag={selectedTag}
            onSelectTag={setSelectedTag}
            onSelectNote={(note) => {
              if (note.id) openNotes([note.id]);
            }}
            onSelectTodoList={(id) => {
              openTodoList(id);
            }}
            onSwitchToNotes={() => setActiveView("notes")}
            onSwitchToTodos={() => setActiveView("todos")}
          />
        ) : activeNote ? (
          <NoteEditor
            saveRef={saveEditorRef}
            key={activeNote.id}
            note={activeNote}
            availableTags={availableTags}
            folders={allFolderNames}
            viewMode={editorViewMode}
            onViewModeChange={setEditorViewMode}
            onSave={handleSaveNote}
            onOpenPublish={(note) => setPublishModalNote(note)}
            onShowToast={showToast}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-neutral-500">
            <h2 className="text-xl font-bold mb-2 text-neutral-300">{notes.length ? "No open notes" : "No notes yet"}</h2>
            <p className="text-xs mb-4">{notes.length ? "Open a note from the sidebar or search." : "Create a note or import a Markdown file to get started."}</p>
            <button
              onClick={() => handleCreateNewNote()}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow-lg shadow-indigo-600/30"
            >
              Create New Note
            </button>
          </div>
        )}
      </main>

      {/* Quick Search / Command Palette Modal (⌘K or /) */}
      <QuickSearchModal
        isOpen={isQuickSearchOpen}
        onClose={() => setIsQuickSearchOpen(false)}
        notes={notes}
        activeNote={activeView === "notes" ? activeNote ?? null : null}
        isTodosView={activeView === "todos"}
        onSelectNote={(note: Note) => {
          if (note.id) openNotes([note.id]);
        }}
        onCreateNewNote={handleCreateNewNote}
        onToggleEditorMode={toggleEditorMode}
        onSaveCurrentNote={() => saveEditorRef.current?.()}
        onChangeView={(view: "notes" | "todos" | "tags") => {
          setActiveView(view);
          setIsMobileOpen(false);
        }}
        onOpenImport={() => setIsImportOpen(true)}
        onExportAll={handleExportAll}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* Modals */}
      {publishModalNote && (
        <PublishModal
          note={publishModalNote}
          isOpen={!!publishModalNote}
          onClose={() => setPublishModalNote(null)}
          onTogglePublish={handleTogglePublish}
        />
      )}

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onBatchImport={handleBatchImport}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onResetComplete={() => {
          setTabs(null);
        }}
      />

      {/* Toast Notification Pill */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-neutral-900/95 border border-indigo-500/40 text-neutral-100 text-xs font-semibold shadow-2xl shadow-indigo-950/60 backdrop-blur-xl animate-in fade-in slide-in-from-bottom-3 duration-200">
          <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
