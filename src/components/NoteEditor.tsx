"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import type { Editor } from "@tiptap/core";
import { Note } from "@/lib/types";
import { db } from "@/lib/db";
import { saveImageToArtifacts } from "@/lib/media";
import { generateSlug, extractTitle, extractInlineTags, downloadFile, formatNoteToMarkdown, toggleTaskInContent } from "@/lib/markdown";
import dynamic from "next/dynamic";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { getCaretCoordinates } from "@/lib/caret-coordinates";
import { SlashCommandMenu, SLASH_COMMANDS, SlashCommand } from "./SlashCommandMenu";
import { FloatingSelectionToolbar, SelectionAction } from "./FloatingSelectionToolbar";
import {
  Globe,
  Download,
  Printer,
  Folder,
  ChevronDown,
  Edit3,
  Columns,
  CheckCircle2,
  Bold,
  Italic,
  Strikethrough,
  Heading,
  CheckSquare,
  ListOrdered,
  List,
  Table,
  Link2,
  ImageIcon,
  Quote,
  Code,
  Code2,
  Minus,
  MoreVertical,
} from "lucide-react";

const RichNoteEditor = dynamic(() => import("./RichNoteEditor"), {
  ssr: false,
  loading: () => <p className="py-4 text-sm text-neutral-400">Opening editor…</p>,
});

interface NoteEditorProps {
  saveRef?: React.Ref<() => void>;
  note: Note;
  onSave: (updated: Note) => Promise<void>;
  onOpenPublish: (note: Note) => void;
  availableTags?: string[];
  folders?: string[];
  viewMode?: "split" | "edit";
  onViewModeChange?: (mode: "split" | "edit") => void;
  onShowToast?: (msg: string) => void;
}

export const NoteEditor: React.FC<NoteEditorProps> = ({
  saveRef,
  note,
  onSave,
  onOpenPublish,
  availableTags = [],
  folders = ["Work", "Home"],
  viewMode: controlledViewMode,
  onViewModeChange,
  onShowToast,
}) => {
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [slug, setSlug] = useState(note.slug);
  const [tags, setTags] = useState<string[]>(note.tags);
  const [folder, setFolder] = useState<string | undefined>(note.folder);
  const [isFolderMenuOpen, setIsFolderMenuOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

  // Notion-style Slash Command Menu state (Phase 2)
  const [isSlashOpen, setIsSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState("");
  const [slashPosition, setSlashPosition] = useState({ top: 0, left: 0 });
  const [slashStartIndex, setSlashStartIndex] = useState(0);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);

  const isSlashOpenRef = useRef(false);
  const slashQueryRef = useRef("");
  const slashSelectedIndexRef = useRef(0);
  const filteredSlashCommandsRef = useRef<SlashCommand[]>([]);

  useEffect(() => {
    isSlashOpenRef.current = isSlashOpen;
  }, [isSlashOpen]);

  useEffect(() => {
    slashQueryRef.current = slashQuery;
  }, [slashQuery]);

  useEffect(() => {
    slashSelectedIndexRef.current = slashSelectedIndex;
  }, [slashSelectedIndex]);

  // Floating Selection Formatting Toolbar state (Phase 4)
  const [isSelectionToolbarOpen, setIsSelectionToolbarOpen] = useState(false);
  const [selectionToolbarPosition, setSelectionToolbarPosition] = useState<{
    top: number;
    left: number;
    height?: number;
  }>({ top: 0, left: 0, height: 22 });

  const [tagInput, setTagInput] = useState("");
  const [isTagSuggestionsOpen, setIsTagSuggestionsOpen] = useState(false);
  const [internalViewMode, setInternalViewMode] = useState<"split" | "edit">("split");
  const [isSaved, setIsSaved] = useState(true);
  const [richEditor, setRichEditor] = useState<Editor | null>(null);
  const handleRichEditorReady = useCallback((editor: Editor | null) => {
    setRichEditor(editor);
  }, []);

  const [richActive, setRichActive] = useState({
    bold: false,
    italic: false,
    strike: false,
    h1: false,
    h2: false,
    h3: false,
    taskList: false,
    bulletList: false,
    orderedList: false,
    link: false,
    blockquote: false,
    code: false,
    codeBlock: false,
    superscript: false,
    subscript: false,
  });

  useEffect(() => {
    if (!richEditor) return;
    const syncRichState = () => {
      setRichActive({
        bold: richEditor.isActive("bold"),
        italic: richEditor.isActive("italic"),
        strike: richEditor.isActive("strike"),
        h1: richEditor.isActive("heading", { level: 1 }),
        h2: richEditor.isActive("heading", { level: 2 }),
        h3: richEditor.isActive("heading", { level: 3 }),
        taskList: richEditor.isActive("taskList"),
        bulletList: richEditor.isActive("bulletList"),
        orderedList: richEditor.isActive("orderedList"),
        link: richEditor.isActive("link"),
        blockquote: richEditor.isActive("blockquote"),
        code: richEditor.isActive("code"),
        codeBlock: richEditor.isActive("codeBlock"),
        superscript: richEditor.isActive("superscript"),
        subscript: richEditor.isActive("subscript"),
      });

      if (latestDataRef.current.viewMode !== "edit") return;

      const { from, to, empty } = richEditor.state.selection;
      if (!empty) {
        isSlashOpenRef.current = false;
        setIsSlashOpen(false);
        try {
          const startCoords = richEditor.view.coordsAtPos(from);
          const endCoords = richEditor.view.coordsAtPos(to);
          setSelectionToolbarPosition({
            top: Math.min(startCoords.top, endCoords.top),
            left: (startCoords.left + endCoords.left) / 2,
            height: Math.max(20, Math.abs(startCoords.bottom - startCoords.top)),
          });
          setIsSelectionToolbarOpen(true);
        } catch {
          setIsSelectionToolbarOpen(false);
        }
        return;
      }

      setIsSelectionToolbarOpen(false);

      if (richEditor.isActive("codeBlock")) {
        isSlashOpenRef.current = false;
        setIsSlashOpen(false);
        return;
      }

      const $from = richEditor.state.selection.$from;
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
      const slashMatch = textBefore.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);

      if (slashMatch) {
        const query = slashMatch[1];
        const slashFrom = from - query.length - 1;
        if (!isSlashOpenRef.current || slashQueryRef.current !== query) {
          slashSelectedIndexRef.current = 0;
          setSlashSelectedIndex(0);
        }
        slashQueryRef.current = query;
        isSlashOpenRef.current = true;
        setSlashQuery(query);
        setSlashStartIndex(slashFrom);
        try {
          const coords = richEditor.view.coordsAtPos(slashFrom);
          setSlashPosition({ top: coords.bottom + 6, left: coords.left });
        } catch {
          // Keep previous coordinates if pos is temporarily out of range
        }
        setIsSlashOpen(true);
      } else {
        isSlashOpenRef.current = false;
        setIsSlashOpen(false);
      }
    };

    syncRichState();
    richEditor.on("transaction", syncRichState);
    richEditor.on("selectionUpdate", syncRichState);
    return () => {
      richEditor.off("transaction", syncRichState);
      richEditor.off("selectionUpdate", syncRichState);
    };
  }, [richEditor]);

  // Interactive MS Word-style Table Grid Picker state
  const [isTablePickerOpen, setIsTablePickerOpen] = useState(false);
  const [tablePickerPos, setTablePickerPos] = useState({ top: 0, left: 0 });
  const [hoveredGrid, setHoveredGrid] = useState({ rows: 3, cols: 3 });
  const [isDraggingGrid, setIsDraggingGrid] = useState(false);
  const tableButtonRef = useRef<HTMLButtonElement>(null);

  // Image Upload / URL Menu state
  const [isImageMenuOpen, setIsImageMenuOpen] = useState(false);
  const [imageMenuPos, setImageMenuPos] = useState({ top: 0, left: 0 });
  const imageButtonRef = useRef<HTMLButtonElement>(null);
  const imageFileInputRef = useRef<HTMLInputElement>(null);

  const handleUploadImageFiles = async (files: FileList | File[]) => {
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;

    for (const file of imageFiles) {
      try {
        const { artifactUrl } = await saveImageToArtifacts(file, note.id ?? 0);
        const alt = file.name || "Uploaded image";
        if (latestDataRef.current.viewMode === "edit" && richEditor) {
          richEditor.chain().focus().setImage({ src: artifactUrl, alt }).run();
        } else {
          handleInsertText(`![${alt}](${artifactUrl})\n`);
        }
      } catch (err) {
        console.error("Failed to upload image:", err);
        onShowToast?.("Failed to save image");
      }
    }
    onShowToast?.(imageFiles.length > 1 ? `Saved ${imageFiles.length} images locally` : "Image saved locally");
  };

  useEffect(() => {
    if (!isImageMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        !target.closest?.(".image-insert-menu") &&
        !imageButtonRef.current?.contains(target)
      ) {
        setIsImageMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsImageMenuOpen(false);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [isImageMenuOpen]);

  useEffect(() => {
    if (!isTablePickerOpen) return;
    const handlePointerUpGlobal = () => setIsDraggingGrid(false);
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        !target.closest?.(".table-grid-picker") &&
        !tableButtonRef.current?.contains(target)
      ) {
        setIsTablePickerOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsTablePickerOpen(false);
    };
    window.addEventListener("pointerup", handlePointerUpGlobal);
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("pointerup", handlePointerUpGlobal);
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [isTablePickerOpen]);

  const handleInsertTable = (rows: number, cols: number) => {
    const safeRows = Math.max(1, rows);
    const safeCols = Math.max(1, cols);
    if (viewMode === "edit") {
      richEditor?.chain().focus().insertTable({ rows: safeRows, cols: safeCols, withHeaderRow: true }).run();
    } else {
      const header = `| ${Array.from({ length: safeCols }, (_, i) => `Header ${i + 1}`).join(" | ")} |`;
      const sep = `| ${Array.from({ length: safeCols }, () => "---").join(" | ")} |`;
      const bodyRow = `| ${Array.from({ length: safeCols }, (_, i) => `Cell ${i + 1}`).join(" | ")} |`;
      const bodyRows = Array.from({ length: Math.max(1, safeRows - 1) }, () => bodyRow);
      handleInsertText(`\n${[header, sep, ...bodyRows].join("\n")}\n\n`);
    }
    setIsTablePickerOpen(false);
    setIsDraggingGrid(false);
  };

  const toolbarBtnClass = (active = false, padding = "p-1.5") =>
    `${padding} rounded-md transition-colors border ${
      active
        ? "bg-indigo-600/30 text-indigo-200 border-indigo-500/50 shadow-xs"
        : "border-transparent text-neutral-400 hover:text-white hover:bg-white/[0.08]"
    }`;

  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (mode: "split" | "edit") => {
    setInternalViewMode(mode);
    onViewModeChange?.(mode);
    setIsSlashOpen(false);
    setIsSelectionToolbarOpen(false);
  };

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);


  // Keep latest data in ref for shortcuts
  const latestDataRef = useRef({ title, content, tags, note, viewMode, folder });
  useEffect(() => {
    latestDataRef.current = { title, content, tags, note, viewMode, folder };
  }, [title, content, tags, note, viewMode, folder]);

  // Sync state when active note changes
  useEffect(() => {
    setTitle(note.title);
    setContent(note.content);
    setSlug(note.slug);
    setTags(note.tags);
    setFolder(note.folder);
    setIsSaved(true);

    if (note.title.startsWith("Untitled Note")) {
      setTimeout(() => {
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
      }, 100);
    }
  }, [note.id]);

  // Close folder menu and floating popups on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      setIsFolderMenuOpen(false);
      const target = e.target as HTMLElement;
      const inSplitEditor = textareaRef.current?.contains(target);
      const inRichEditor = Boolean(target.closest?.(".ProseMirror"));
      if (
        !inSplitEditor &&
        !inRichEditor &&
        !target.closest?.(".slash-command-menu") &&
        !target.closest?.(".floating-selection-toolbar")
      ) {
        setIsSlashOpen(false);
        setIsSelectionToolbarOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (viewMode === "split") textareaRef.current?.focus();
  }, [viewMode]);

  useEffect(() => setFolder(note.folder), [note.folder]);

  // Reflect external note content updates (e.g., when a synced Todo toggles a task)
  useEffect(() => {
    if (isSaved && note.content !== content) {
      setContent(note.content);
    }
  }, [note.content]);

  const handleSave = async () => {
    const { title: curTitle, content: curContent, tags: curTags, note: curNote, folder: curFolder } = latestDataRef.current;
    const derivedSlug = curNote.slug || generateSlug(curTitle || "Untitled");
    const derivedTitle = curTitle.trim() || extractTitle(curContent, "Untitled Note");
    const inlineTags = extractInlineTags(curContent);
    const combinedTags = Array.from(new Set([...curTags, ...inlineTags]));

    const updatedNote: Note = {
      ...curNote,
      title: derivedTitle,
      slug: derivedSlug,
      content: curContent,
      tags: combinedTags,
      folder: curFolder,
      updated_at: new Date().toISOString(),
    };

    try {
      await onSave(updatedNote);
      const latest = latestDataRef.current;
      if (latest.title === curTitle && latest.content === curContent && latest.tags === curTags && latest.folder === curFolder) {
        setIsSaved(true);
      }
      return true;
    } catch (error) {
      console.error("Failed to save note", error);
      setIsSaved(false);
      onShowToast?.("Could not save note. Please try again.");
      return false;
    }
  };

  const handleManualSave = async () => {
    if (await handleSave()) onShowToast?.("Note saved!");
  };

  React.useImperativeHandle(saveRef, () => handleManualSave);

  // Flush a pending edit when a tab closes or another workspace replaces this editor.
  const pendingSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (pendingSave.current !== null) {
        clearTimeout(pendingSave.current);
        pendingSave.current = null;
        void handleSave();
      }
    };
  }, []);

  useEffect(() => {
    if (pendingSave.current !== null) clearTimeout(pendingSave.current);
    pendingSave.current = null;
    if (isSaved) return;
    pendingSave.current = setTimeout(() => {
      pendingSave.current = null;
      void handleSave();
    }, 600);
  }, [title, content, tags, folder, isSaved]);

  // Keyboard navigation for Slash Command Menu in Edit mode
  useEffect(() => {
    if (viewMode !== "edit" || !isSlashOpen) return;
    const handleRichSlashKeyDown = (e: KeyboardEvent) => {
      const commands = filteredSlashCommandsRef.current;
      const len = commands.length;
      if (len === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        const nextIdx = (slashSelectedIndexRef.current + 1) % len;
        slashSelectedIndexRef.current = nextIdx;
        setSlashSelectedIndex(nextIdx);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const prevIdx = (slashSelectedIndexRef.current - 1 + len) % len;
        slashSelectedIndexRef.current = prevIdx;
        setSlashSelectedIndex(prevIdx);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        const currentIdx = Math.min(slashSelectedIndexRef.current, len - 1);
        executeSlashCommand(commands[currentIdx]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        isSlashOpenRef.current = false;
        setIsSlashOpen(false);
      }
    };
    window.addEventListener("keydown", handleRichSlashKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleRichSlashKeyDown, { capture: true });
  }, [viewMode, isSlashOpen]);

  // Keyboard Shortcuts (⌘S: Save Note)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. Save Note: ⌘ + S or Ctrl + S
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "s" || e.code === "KeyS")) {
        e.preventDefault();
        e.stopPropagation();
        handleManualSave();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, []);

  // The workspace handles its global shortcut. Standalone note pages own theirs.
  useEffect(() => {
    if (controlledViewMode !== undefined) return;
    const toggle = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setViewMode(viewMode === "split" ? "edit" : "split");
      }
    };
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [controlledViewMode, viewMode]);

  const handleInsertText = (before: string, after: string = "") => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.focus();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = textarea.value.substring(start, end);
    const hasSelection = Boolean(selectedText);
    const replacement = `${before}${selectedText || (after ? "text" : "")}${after}`;

    let success = false;
    try {
      success = document.execCommand("insertText", false, replacement);
    } catch {
      success = false;
    }

    if (!success) {
      const newContent = textarea.value.substring(0, start) + replacement + textarea.value.substring(end);
      setContent(newContent);
    } else {
      setContent(textarea.value);
    }

    setIsSaved(false);

    if (!hasSelection && after) {
      const selectStart = start + before.length;
      const selectEnd = selectStart + 4;
      textarea.setSelectionRange(selectStart, selectEnd);
    }
  };

  const syncNoteTasksToTodos = async (markdownContent: string) => {
    if (!note.id) return;
    try {
      const linkedTodos = await db.todos.where("source_note_id").equals(note.id).toArray();
      if (linkedTodos.length === 0) return;

      const taskStates: boolean[] = [];
      const regex = /(?:^|\n)\s*[-*+]\s+\[([ xX])\]/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(markdownContent)) !== null) {
        taskStates.push(match[1].toLowerCase() === "x");
      }

      const now = new Date().toISOString();
      for (const todo of linkedTodos) {
        if (todo.id && todo.source_task_index !== undefined && todo.source_task_index < taskStates.length) {
          const nextCompleted = taskStates[todo.source_task_index];
          if (todo.completed !== nextCompleted) {
            await db.todos.update(todo.id, { completed: nextCompleted, updated_at: now });
          }
        }
      }
    } catch (err) {
      console.error("Failed to sync note tasks to todos:", err);
    }
  };

  const handleSendTaskToTodos = async (taskIndex: number | null, taskText: string, checked: boolean) => {
    const cleanText = taskText.trim();
    if (!cleanText || !note.id) return;

    try {
      let resolvedIndex = taskIndex;
      if (resolvedIndex === null) {
        let idx = 0;
        const lines = content.split("\n");
        for (const line of lines) {
          const m = line.match(/^\s*[-*+]\s+\[[ xX]\]\s*(.*)$/);
          if (m) {
            if (m[1].trim() === cleanText) {
              resolvedIndex = idx;
              break;
            }
            idx++;
          }
        }
      }

      const existing = await db.todos.where("source_note_id").equals(note.id).toArray();
      const duplicate = existing.find(
        (t) =>
          (resolvedIndex !== null && t.source_task_index === resolvedIndex) ||
          t.title.trim() === cleanText
      );
      if (duplicate) {
        if (duplicate.id && duplicate.completed !== checked) {
          await db.todos.update(duplicate.id, {
            completed: checked,
            updated_at: new Date().toISOString(),
          });
        }
        onShowToast?.("Already synced with Todos");
        return;
      }

      let lists = await db.todoLists.orderBy("updated_at").reverse().toArray();
      let targetListId = lists[0]?.id;
      if (!targetListId) {
        targetListId = await db.todoLists.add({
          title: "My Tasks",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }

      const now = new Date().toISOString();
      await db.todos.add({
        list_id: targetListId,
        title: cleanText,
        description: `From note: ${title || note.title}`,
        completed: checked,
        priority: "medium",
        tags: note.tags || [],
        source_note_id: note.id,
        source_task_index: resolvedIndex ?? undefined,
        created_at: now,
        updated_at: now,
      });

      onShowToast?.("Added to Todos (completion synced)");
    } catch (err) {
      console.error("Failed to send task to todos:", err);
      onShowToast?.("Could not add task to Todos");
    }
  };

  // Interactive checklist toggling in Preview and Split mode (Phase 3)
  const handleToggleTask = (taskIndex: number, checked: boolean) => {
    setContent((prev) => {
      const updated = toggleTaskInContent(prev, taskIndex, checked);
      void syncNoteTasksToTodos(updated);
      return updated;
    });
    setIsSaved(false);
  };

  const handleToggleHeading = (level: number = 1) => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const lineStart = content.lastIndexOf("\n", start - 1) + 1;
    const nextNewline = content.indexOf("\n", end);
    const lineEnd = nextNewline === -1 ? content.length : nextNewline;

    const blockText = content.substring(lineStart, lineEnd);
    const lines = blockText.split("\n");
    const prefix = "#".repeat(level) + " ";

    const allMatch = lines.every((l) => l.startsWith(prefix));
    const newLines = lines.map((l) => {
      const stripped = l.replace(/^#{1,6}\s+/, "");
      return allMatch ? stripped : `${prefix}${stripped}`;
    });

    const replacement = newLines.join("\n");
    const newContent = content.substring(0, lineStart) + replacement + content.substring(lineEnd);
    setContent(newContent);
    setIsSaved(false);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(lineStart, lineStart + replacement.length);
    }, 0);
  };

  const handleToggleBlockquote = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const lineStart = content.lastIndexOf("\n", start - 1) + 1;
    const nextNewline = content.indexOf("\n", end);
    const lineEnd = nextNewline === -1 ? content.length : nextNewline;

    const blockText = content.substring(lineStart, lineEnd);
    const lines = blockText.split("\n");

    const allMatch = lines.every((l) => /^\s*>\s*/.test(l));
    const newLines = lines.map((l) => {
      if (allMatch) {
        return l.replace(/^(\s*)>\s?/, "$1");
      } else {
        return `> ${l}`;
      }
    });

    const replacement = newLines.join("\n");
    const newContent = content.substring(0, lineStart) + replacement + content.substring(lineEnd);
    setContent(newContent);
    setIsSaved(false);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(lineStart, lineStart + replacement.length);
    }, 0);
  };

  const updateSlashPosition = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const coords = getCaretCoordinates(textarea, slashStartIndex);
    setSlashPosition({
      top: coords.top + coords.height + 6,
      left: coords.left,
    });
  };

  const updateSelectionPosition = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const coordsStart = getCaretCoordinates(textarea, start);
    const coordsEnd = getCaretCoordinates(textarea, end);
    const isSameLine = Math.abs(coordsStart.top - coordsEnd.top) < 12;
    const centerX = isSameLine
      ? (coordsStart.left + coordsEnd.left) / 2
      : coordsStart.left;

    setSelectionToolbarPosition({
      top: coordsStart.top,
      left: centerX,
      height: coordsStart.height || 22,
    });
  };

  const handleContentOrSelectionChange = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    // Check selection for Floating Toolbar (Phase 4)
    if (start !== end && end - start > 0) {
      const selected = textarea.value.substring(start, end).trim();
      if (selected.length > 0) {
        setIsSlashOpen(false);
        const coordsStart = getCaretCoordinates(textarea, start);
        const coordsEnd = getCaretCoordinates(textarea, end);
        const isSameLine = Math.abs(coordsStart.top - coordsEnd.top) < 12;
        const centerX = isSameLine
          ? (coordsStart.left + coordsEnd.left) / 2
          : coordsStart.left;

        setSelectionToolbarPosition({
          top: coordsStart.top,
          left: centerX,
          height: coordsStart.height || 22,
        });
        setIsSelectionToolbarOpen(true);
        return;
      }
    }
    setIsSelectionToolbarOpen(false);

    // Check Slash Command trigger (Phase 2)
    const cursor = start;
    const lineStart = textarea.value.lastIndexOf("\n", cursor - 1) + 1;
    const textBeforeCursor = textarea.value.substring(lineStart, cursor);

    const slashMatch = textBeforeCursor.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
    if (slashMatch) {
      const query = slashMatch[1];
      const slashIdx = cursor - query.length - 1;
      const coords = getCaretCoordinates(textarea, slashIdx);

      // Only reset selectedIndex to 0 if the query changed or the menu was not open!
      if (!isSlashOpenRef.current || slashQueryRef.current !== query) {
        slashSelectedIndexRef.current = 0;
        setSlashSelectedIndex(0);
      }

      slashQueryRef.current = query;
      isSlashOpenRef.current = true;

      setSlashQuery(query);
      setSlashStartIndex(slashIdx);
      setSlashPosition({
        top: coords.top + coords.height + 6,
        left: coords.left,
      });
      setIsSlashOpen(true);
    } else {
      isSlashOpenRef.current = false;
      setIsSlashOpen(false);
    }
  };

  const promptEditLink = () => {
    if (!richEditor) return;
    const prevUrl = richEditor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Enter link URL:", prevUrl || "https://");
    if (url === null) return;
    if (url === "") {
      richEditor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else if (richEditor.state.selection.empty) {
      richEditor.chain().focus().insertContent(`<a href="${url}">${url}</a>`).run();
    } else {
      richEditor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    }
  };

  const executeSlashCommand = (cmd: SlashCommand) => {
    if (viewMode === "edit" && richEditor) {
      const to = richEditor.state.selection.from;
      const from = Math.max(0, Math.min(slashStartIndex, to));
      const chain = richEditor.chain().focus().deleteRange({ from, to });

      switch (cmd.id) {
        case "text":
          chain.setParagraph().run();
          break;
        case "h1":
          chain.setHeading({ level: 1 }).run();
          break;
        case "h2":
          chain.setHeading({ level: 2 }).run();
          break;
        case "h3":
          chain.setHeading({ level: 3 }).run();
          break;
        case "bold":
          chain.toggleBold().run();
          break;
        case "italic":
          chain.toggleItalic().run();
          break;
        case "html-link":
        case "link":
          chain.run();
          promptEditLink();
          break;
        case "divider":
          chain.setHorizontalRule().run();
          break;
        case "task":
          chain.toggleTaskList().run();
          break;
        case "bullet":
          chain.toggleBulletList().run();
          break;
        case "number":
          chain.toggleOrderedList().run();
          break;
        case "callout-note":
          chain.insertContent({ type: "sourceBlock", attrs: { source: "> [!NOTE]\n> Callout text" } }).run();
          break;
        case "callout-tip":
          chain.insertContent({ type: "sourceBlock", attrs: { source: "> [!TIP]\n> Tip text" } }).run();
          break;
        case "callout-warning":
          chain.insertContent({ type: "sourceBlock", attrs: { source: "> [!WARNING]\n> Warning text" } }).run();
          break;
        case "quote":
          chain.toggleBlockquote().run();
          break;
        case "code":
          chain.toggleCodeBlock().run();
          break;
        case "mermaid":
          chain.insertContent({ type: "sourceBlock", attrs: { source: "```mermaid\ngraph TD;\n    A[Start] --> B[Process];\n    B --> C[End];\n```" } }).run();
          break;
        case "math":
          chain.insertContent({ type: "sourceBlock", attrs: { source: "$$\nE = mc^2\n$$" } }).run();
          break;
        case "table":
          chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
          break;
        case "wikilink":
          chain.insertContent("[[note]]").run();
          break;
        case "image": {
          chain.run();
          imageFileInputRef.current?.click();
          break;
        }
        default:
          chain.run();
      }
      isSlashOpenRef.current = false;
      setIsSlashOpen(false);
      return;
    }

    const textarea = textareaRef.current;
    if (!textarea) return;

    const cursor = textarea.selectionStart;
    const from = Math.max(0, slashStartIndex);
    const to = Math.max(from, cursor);

    const lineStart = content.lastIndexOf("\n", from - 1) + 1;
    const linePrefix = content.substring(lineStart, from);
    const isLineStart = linePrefix.trim() === "";

    let { replacement, cursorOffset } = cmd.execute(linePrefix);

    const requiresNewline = [
      "h1", "h2", "h3", "task", "bullet", "number",
      "callout-note", "callout-tip", "callout-warning",
      "quote", "code", "mermaid", "math", "table", "divider"
    ].includes(cmd.id);

    if (requiresNewline && !isLineStart) {
      replacement = "\n" + replacement;
      cursorOffset += 1;
    }

    const before = content.substring(0, from);
    const after = content.substring(to);
    const newContent = before + replacement + after;
    setContent(newContent);
    setIsSaved(false);
    setIsSlashOpen(false);

    const newCursor = from + cursorOffset;
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(newCursor, newCursor);
      handleContentOrSelectionChange();
    }, 0);
  };

  const handleSelectionAction = (action: SelectionAction) => {
    if (viewMode === "edit" && richEditor) {
      switch (action) {
        case "bold":
          richEditor.chain().focus().toggleBold().run();
          break;
        case "italic":
          richEditor.chain().focus().toggleItalic().run();
          break;
        case "strikethrough":
          richEditor.chain().focus().toggleStrike().run();
          break;
        case "code":
          richEditor.chain().focus().toggleCode().run();
          break;
        case "heading":
          richEditor.chain().focus().toggleHeading({ level: 1 }).run();
          break;
        case "task":
          richEditor.chain().focus().toggleTaskList().run();
          break;
        case "bullet":
          richEditor.chain().focus().toggleBulletList().run();
          break;
        case "number":
          richEditor.chain().focus().toggleOrderedList().run();
          break;
        case "quote":
          richEditor.chain().focus().toggleBlockquote().run();
          break;
        case "link":
          promptEditLink();
          break;
        case "wikilink": {
          const { from, to } = richEditor.state.selection;
          const selected = richEditor.state.doc.textBetween(from, to, " ");
          richEditor.chain().focus().insertContentAt({ from, to }, `[[${selected || "note"}]]`).run();
          break;
        }
      }
      return;
    }

    switch (action) {
      case "bold":
        handleInsertText("**", "**");
        break;
      case "italic":
        handleInsertText("*", "*");
        break;
      case "strikethrough":
        handleInsertText("~~", "~~");
        break;
      case "code":
        handleInsertText("`", "`");
        break;
      case "link":
        handleInsertText("[", "](https://)");
        break;
      case "wikilink":
        handleInsertText("[[", "]]");
        break;
      case "heading":
        handleToggleHeading(1);
        break;
      case "task":
        handleToggleList("task");
        break;
      case "bullet":
        handleToggleList("bullet");
        break;
      case "number":
        handleToggleList("number");
        break;
      case "quote":
        handleToggleBlockquote();
        break;
    }

    setTimeout(() => {
      handleContentOrSelectionChange();
    }, 10);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length > 0) {
        e.preventDefault();
        void (async () => {
          for (const file of imageFiles) {
            try {
              const { artifactUrl } = await saveImageToArtifacts(file, note.id ?? 0);
              handleInsertText(`![${file.name || "Pasted image"}](${artifactUrl})\n`);
            } catch (err) {
              console.error("Failed to paste image:", err);
              onShowToast?.("Failed to save pasted image");
            }
          }
        })();
        return;
      }
    }

    const text = e.clipboardData.getData("text");
    if (!text) return;

    const trimmed = text.trim();
    // Check if the pasted string is a valid web link (http://, https://, or www.)
    const isUrl = (() => {
      if (!trimmed || /\s/.test(trimmed)) return false;
      try {
        const urlCandidate = trimmed.startsWith("www.") ? `https://${trimmed}` : trimmed;
        const parsed = new URL(urlCandidate);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    })();

    if (isUrl) {
      e.preventDefault();
      const textarea = textareaRef.current;
      if (!textarea) return;

      const fullUrl = trimmed.startsWith("www.") ? `https://${trimmed}` : trimmed;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selected = textarea.value.substring(start, end).trim();

      // If user highlighted text, create [selectedText](fullUrl).
      // If no text selected, create [fullUrl](fullUrl) so it's a clickable link in preview mode.
      const linkMarkdown = selected.length > 0
        ? `[${selected}](${fullUrl})`
        : `[${fullUrl}](${fullUrl})`;

      let success = false;
      try {
        success = document.execCommand("insertText", false, linkMarkdown);
      } catch {
        success = false;
      }

      if (!success) {
        const val = textarea.value;
        const newContent = val.substring(0, start) + linkMarkdown + val.substring(end);
        setContent(newContent);
      } else {
        setContent(textarea.value);
      }

      setIsSaved(false);
      const newCursor = start + linkMarkdown.length;
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(newCursor, newCursor);
        handleContentOrSelectionChange();
      }, 0);
    }
  };

  const handleToggleList = (type: "bullet" | "number" | "task") => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    // Find the full lines spanned by selection
    const lineStart = content.lastIndexOf("\n", start - 1) + 1;
    const nextNewline = content.indexOf("\n", end);
    const lineEnd = nextNewline === -1 ? content.length : nextNewline;

    const blockText = content.substring(lineStart, lineEnd);
    const lines = blockText.split("\n");

    const prefixes = {
      bullet: (idx: number) => "- ",
      number: (idx: number) => `${idx + 1}. `,
      task: (idx: number) => "- [ ] ",
    };

    // Check if all lines already match this format to toggle it off
    const allMatch = lines.every((l) => {
      if (type === "bullet") return /^\s*[-*+]\s+/.test(l);
      if (type === "number") return /^\s*\d+\.\s+/.test(l);
      if (type === "task") return /^\s*[-*+]\s+\[[ xX]?\]\s+/.test(l);
      return false;
    });

    let newLines: string[];
    if (allMatch) {
      // Remove prefixes
      newLines = lines.map((l) => {
        if (type === "bullet") return l.replace(/^(\s*)[-*+]\s+/, "$1");
        if (type === "number") return l.replace(/^(\s*)\d+\.\s+/, "$1");
        if (type === "task") return l.replace(/^(\s*)[-*+]\s+\[[ xX]?\]\s+/, "$1");
        return l;
      });
    } else {
      // Add or replace prefixes
      newLines = lines.map((l, idx) => {
        // Strip any existing list prefix first
        const stripped = l
          .replace(/^(\s*)[-*+]\s+\[[ xX]?\]\s+/, "$1")
          .replace(/^(\s*)[-*+]\s+/, "$1")
          .replace(/^(\s*)\d+\.\s+/, "$1");
        const indentMatch = stripped.match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1] : "";
        const rest = stripped.substring(indent.length);
        return `${indent}${prefixes[type](idx)}${rest}`;
      });
    }

    const replacement = newLines.join("\n");
    const newContent = content.substring(0, lineStart) + replacement + content.substring(lineEnd);
    setContent(newContent);
    setIsSaved(false);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(lineStart, lineStart + replacement.length);
    }, 0);
  };

  const handleAddTag = () => {
    const trimmed = tagInput.trim().toLowerCase().replace(/^#/, "");
    if (trimmed && !tags.includes(trimmed)) {
      const newTags = [...tags, trimmed];
      setTags(newTags);
      setTagInput("");
      setIsSaved(false);
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const newTags = tags.filter((t) => t !== tagToRemove);
    setTags(newTags);
    setIsSaved(false);
  };

  // Helper to find the preceding numbered item count at a specific indentation
  const getPrecedingNumber = (text: string, currentLineStart: number, targetIndent: string): number => {
    const textBefore = text.substring(0, currentLineStart);
    const lines = textBefore.split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      const match = line.match(/^(\s*)(\d+)\.\s+/);
      if (match) {
        const [, indent, numStr] = match;
        if (indent === targetIndent) {
          return parseInt(numStr, 10);
        }
      } else if (line.trim() !== "" && !line.startsWith(targetIndent)) {
        break;
      }
    }
    return 0;
  };

  const cleanSlashQuery = slashQuery.toLowerCase().trim();
  const filteredSlashCommands = SLASH_COMMANDS.filter((cmd) => {
    if (!cleanSlashQuery) return true;
    return (
      cmd.title.toLowerCase().includes(cleanSlashQuery) ||
      cmd.description.toLowerCase().includes(cleanSlashQuery) ||
      cmd.keywords.some((k) => k.toLowerCase().includes(cleanSlashQuery))
    );
  });
  filteredSlashCommandsRef.current = filteredSlashCommands;

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 0. Notion-Style Slash Menu Navigation
    if (isSlashOpenRef.current) {
      const commands = filteredSlashCommandsRef.current;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        if (commands.length > 0) {
          const nextIndex = (slashSelectedIndexRef.current + 1) % commands.length;
          slashSelectedIndexRef.current = nextIndex;
          setSlashSelectedIndex(nextIndex);
        }
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (commands.length > 0) {
          const prevIndex = (slashSelectedIndexRef.current - 1 + commands.length) % commands.length;
          slashSelectedIndexRef.current = prevIndex;
          setSlashSelectedIndex(prevIndex);
        }
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        const currentIdx = slashSelectedIndexRef.current;
        if (commands.length > 0 && currentIdx >= 0 && currentIdx < commands.length) {
          executeSlashCommand(commands[currentIdx]);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        isSlashOpenRef.current = false;
        setIsSlashOpen(false);
        return;
      }
    }
    // Bold shortcut: ⌘B / Ctrl+B
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "b" || e.code === "KeyB")) {
      e.preventDefault();
      handleInsertText("**", "**");
      return;
    }

    // Italic shortcut: ⌘I / Ctrl+I
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "i" || e.code === "KeyI")) {
      e.preventDefault();
      handleInsertText("*", "*");
      return;
    }

    // Backspace key handling for list outdenting and prefix removal
    if (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const textarea = textareaRef.current;
      if (!textarea) return;

      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;

      // Only handle when cursor is collapsed (no text selected)
      if (start === end) {
        const lineStart = content.lastIndexOf("\n", start - 1) + 1;
        const nextNewline = content.indexOf("\n", start);
        const lineEnd = nextNewline === -1 ? content.length : nextNewline;
        const textBeforeCursor = content.substring(lineStart, start);
        const restAfterCursor = content.substring(start, lineEnd);

        // 1. Numbered List prefix: ^(\s*)(\d+)\.\s*$
        const numberPrefixMatch = textBeforeCursor.match(/^(\s*)(\d+)\.\s*$/);
        if (numberPrefixMatch) {
          e.preventDefault();
          const [, indent] = numberPrefixMatch;
          if (indent.length >= 2) {
            // Outdent to parent level and continue previous sequence
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const prevNum = getPrecedingNumber(content, lineStart, newIndent);
            const newNum = prevNum + 1;
            const newLine = `${newIndent}${newNum}. ${restAfterCursor}`;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + `${newIndent}${newNum}. `.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
          } else {
            // No indentation: erase prefix, leaving clean line
            const newLine = restAfterCursor;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(lineStart, lineStart);
            }, 0);
          }
          return;
        }

        // 2. Task List prefix: ^(\s*)([-*+]\s+\[[ xX]?\]\s*)$
        const taskPrefixMatch = textBeforeCursor.match(/^(\s*)([-*+]\s+\[[ xX]?\]\s*)$/);
        if (taskPrefixMatch) {
          e.preventDefault();
          const [, indent, box] = taskPrefixMatch;
          if (indent.length >= 2) {
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const newLine = `${newIndent}${box}${restAfterCursor}`;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + `${newIndent}${box}`.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
          } else {
            const newLine = restAfterCursor;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(lineStart, lineStart);
            }, 0);
          }
          return;
        }

        // 3. Bullet List prefix: ^(\s*)([-*+]\s*)$
        const bulletPrefixMatch = textBeforeCursor.match(/^(\s*)([-*+]\s*)$/);
        if (bulletPrefixMatch) {
          e.preventDefault();
          const [, indent, bullet] = bulletPrefixMatch;
          if (indent.length >= 2) {
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const newLine = `${newIndent}${bullet}${restAfterCursor}`;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + `${newIndent}${bullet}`.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
          } else {
            const newLine = restAfterCursor;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(lineStart, lineStart);
            }, 0);
          }
          return;
        }
      }
    }

    // Tab and Shift+Tab key handling for lists and indentation
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const textarea = textareaRef.current;
      if (!textarea) return;

      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const isMultiLine = start !== end && content.substring(start, end).includes("\n");

      const lineStart = content.lastIndexOf("\n", start - 1) + 1;
      const nextNewline = content.indexOf("\n", end);
      const lineEnd = nextNewline === -1 ? content.length : nextNewline;

      if (isMultiLine) {
        const lines = content.substring(lineStart, lineEnd).split("\n");
        let modifiedLines: string[];
        if (e.shiftKey) {
          modifiedLines = lines.map((l) =>
            l.startsWith("    ") ? l.substring(4) : l.startsWith("  ") ? l.substring(2) : l.replace(/^\t/, "")
          );
        } else {
          modifiedLines = lines.map((l) => "    " + l);
        }
        const replacement = modifiedLines.join("\n");
        const newContent = content.substring(0, lineStart) + replacement + content.substring(lineEnd);
        setContent(newContent);
        setIsSaved(false);
        setTimeout(() => {
          textarea.focus();
          textarea.setSelectionRange(lineStart, lineStart + replacement.length);
        }, 0);
        return;
      }

      // Single line tab / shift-tab handling
      const currentLine = content.substring(lineStart, lineEnd);

      // 1. Numbered List: ^(\s*)(\d+)\.\s*(.*)$
      const numberMatch = currentLine.match(/^(\s*)(\d+)\.\s*(.*)$/);
      if (numberMatch) {
        const [, indent, numStr, rest] = numberMatch;
        if (e.shiftKey) {
          // Shift+Tab: Outdent
          if (indent.length >= 2) {
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const prevNum = getPrecedingNumber(content, lineStart, newIndent);
            const newNum = prevNum + 1;
            const newLine = `${newIndent}${newNum}. ${rest}`;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = rest.trim() ? lineStart + newLine.length : lineStart + `${newIndent}${newNum}. `.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
          }
        } else {
          // Tab: Indent to start/continue a sub-list
          const newIndent = indent + "    ";
          const prevNum = getPrecedingNumber(content, lineStart, newIndent);
          const newNum = prevNum + 1; // Resets to 1 if no preceding item at this indent
          const newLine = `${newIndent}${newNum}. ${rest}`;
          const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
          setContent(newContent);
          setIsSaved(false);
          const newCursor = rest.trim() ? lineStart + newLine.length : lineStart + `${newIndent}${newNum}. `.length;
          setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(newCursor, newCursor);
          }, 0);
        }
        return;
      }

      // 2. Task List: ^(\s*)([-*+]\s+\[[ xX]?\]\s*)(.*)$
      const taskMatch = currentLine.match(/^(\s*)([-*+]\s+\[[ xX]?\]\s*)(.*)$/);
      if (taskMatch) {
        const [, indent, box, rest] = taskMatch;
        if (e.shiftKey) {
          if (indent.length >= 2) {
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const newLine = `${newIndent}${box}${rest}`;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + newLine.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
          }
        } else {
          const newIndent = indent + "    ";
          const newLine = `${newIndent}${box}${rest}`;
          const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
          setContent(newContent);
          setIsSaved(false);
          const newCursor = lineStart + newLine.length;
          setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(newCursor, newCursor);
          }, 0);
        }
        return;
      }

      // 3. Bullet List: ^(\s*)([-*+]\s+)(.*)$
      const bulletMatch = currentLine.match(/^(\s*)([-*+]\s+)(.*)$/);
      if (bulletMatch) {
        const [, indent, bullet, rest] = bulletMatch;
        if (e.shiftKey) {
          if (indent.length >= 2) {
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const newLine = `${newIndent}${bullet}${rest}`;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + newLine.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
          }
        } else {
          const newIndent = indent + "    ";
          const newLine = `${newIndent}${bullet}${rest}`;
          const newContent = content.substring(0, lineStart) + newLine + content.substring(lineEnd);
          setContent(newContent);
          setIsSaved(false);
          const newCursor = lineStart + newLine.length;
          setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(newCursor, newCursor);
          }, 0);
        }
        return;
      }

      // 4. Regular Text (not in a list)
      if (e.shiftKey) {
        if (currentLine.startsWith("    ")) {
          const newContent = content.substring(0, lineStart) + currentLine.substring(4) + content.substring(lineEnd);
          setContent(newContent);
          setIsSaved(false);
          const newCursor = Math.max(lineStart, start - 4);
          setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(newCursor, newCursor);
          }, 0);
        } else if (currentLine.startsWith("  ")) {
          const newContent = content.substring(0, lineStart) + currentLine.substring(2) + content.substring(lineEnd);
          setContent(newContent);
          setIsSaved(false);
          const newCursor = Math.max(lineStart, start - 2);
          setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(newCursor, newCursor);
          }, 0);
        }
      } else {
        const spaces = "    ";
        const newContent = content.substring(0, start) + spaces + content.substring(end);
        setContent(newContent);
        setIsSaved(false);
        const newCursor = start + spaces.length;
        setTimeout(() => {
          textarea.focus();
          textarea.setSelectionRange(newCursor, newCursor);
        }, 0);
      }
      return;
    }

    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const textarea = textareaRef.current;
      if (!textarea) return;

      const cursor = textarea.selectionStart;
      const lineStart = content.lastIndexOf("\n", cursor - 1) + 1;
      const lineEnd = content.indexOf("\n", cursor);
      const actualLineEnd = lineEnd === -1 ? content.length : lineEnd;
      const textBeforeCursor = content.substring(lineStart, cursor);

      const insertNext = (nextPrefix: string) => {
        e.preventDefault();
        const newContent = content.substring(0, cursor) + nextPrefix + content.substring(cursor);
        setContent(newContent);
        setIsSaved(false);
        const newCursorPos = cursor + nextPrefix.length;
        setTimeout(() => {
          textarea.focus();
          textarea.setSelectionRange(newCursorPos, newCursorPos);
        }, 0);
      };

      const clearLine = () => {
        e.preventDefault();
        const newContent = content.substring(0, lineStart) + content.substring(actualLineEnd);
        setContent(newContent);
        setIsSaved(false);
        setTimeout(() => {
          textarea.focus();
          textarea.setSelectionRange(lineStart, lineStart);
        }, 0);
      };

      // 1. Task List: - [ ] or - [x] or * [ ]
      const taskMatch = textBeforeCursor.match(/^(\s*[-*+]\s+\[[ xX]?\]\s+)(.*)$/);
      if (taskMatch) {
        const [, prefix, rest] = taskMatch;
        const indentMatch = prefix.match(/^\s*/);
        const indent = indentMatch ? indentMatch[0] : "";
        if (!rest.trim()) {
          // If indented, outdent on Enter
          if (indent.length >= 2) {
            e.preventDefault();
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const newLine = `${newIndent}- [ ] `;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(actualLineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + newLine.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
            return;
          }
          clearLine();
          return;
        }

        insertNext(`\n${indent}- [ ] `);
        return;
      }

      // 2. Numbered List: 1. test
      const numberMatch = textBeforeCursor.match(/^(\s*)(\d+)\.\s+(.*)$/);
      if (numberMatch) {
        const [, indent, numStr, rest] = numberMatch;
        if (!rest.trim()) {
          // If indented (nested sub-list), outdent back to parent level on Enter
          if (indent.length >= 2) {
            e.preventDefault();
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const prevNum = getPrecedingNumber(content, lineStart, newIndent);
            const newNum = prevNum + 1;
            const newLine = `${newIndent}${newNum}. `;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(actualLineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + newLine.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
            return;
          }
          clearLine();
          return;
        }

        const nextNum = parseInt(numStr, 10) + 1;
        insertNext(`\n${indent}${nextNum}. `);
        return;
      }

      // 3. Unordered Bullet List: - test or * test
      const bulletMatch = textBeforeCursor.match(/^(\s*)([-*+])\s+(.*)$/);
      if (bulletMatch) {
        const [, indent, bulletSymbol, rest] = bulletMatch;
        if (!rest.trim()) {
          if (indent.length >= 2) {
            e.preventDefault();
            const newIndent = indent.length >= 4 ? indent.substring(4) : "";
            const newLine = `${newIndent}${bulletSymbol} `;
            const newContent = content.substring(0, lineStart) + newLine + content.substring(actualLineEnd);
            setContent(newContent);
            setIsSaved(false);
            const newCursor = lineStart + newLine.length;
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(newCursor, newCursor);
            }, 0);
            return;
          }
          clearLine();
          return;
        }

        insertNext(`\n${indent}${bulletSymbol} `);
        return;
      }
    }
  };

  const renderTagsManager = () => (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-neutral-300 text-[11px] group hover:border-white/[0.15] transition-colors"
        >
          <span className="text-neutral-500">#</span>
          <span>{tag}</span>
          <button
            type="button"
            onClick={() => handleRemoveTag(tag)}
            className="text-neutral-500 hover:text-neutral-300 ml-0.5 text-[10px]"
            title="Remove tag"
          >
            ×
          </button>
        </span>
      ))}

      {/* Inline Add Tag */}
      <div className="relative">
        <input
          type="text"
          placeholder="+ tag"
          value={tagInput}
          onChange={(e) => {
            setTagInput(e.target.value);
            setIsTagSuggestionsOpen(true);
          }}
          onFocus={() => setIsTagSuggestionsOpen(true)}
          onBlur={() => setTimeout(() => setIsTagSuggestionsOpen(false), 200)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAddTag();
              setIsTagSuggestionsOpen(false);
            }
          }}
          className="bg-transparent border border-dashed border-white/[0.1] rounded-md px-2 py-0.5 text-[11px] text-neutral-300 placeholder-neutral-600 focus:outline-none focus:border-white/[0.3] w-20 transition-colors"
        />

        {/* Tag Suggestions Dropdown */}
        {isTagSuggestionsOpen && (
          <div className="absolute left-0 top-full mt-1.5 w-44 bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl z-50 max-h-44 overflow-y-auto p-1 text-xs backdrop-blur-xl">
            <div className="px-2 py-1 text-[10px] font-semibold text-neutral-500 border-b border-neutral-800/60">
              Existing Tags
            </div>
            {availableTags
              .filter(
                (t) =>
                  !tags.includes(t) &&
                  (!tagInput.trim() ||
                    t.toLowerCase().includes(tagInput.trim().toLowerCase().replace(/^#/, "")))
              )
              .map((suggestedTag) => (
                <button
                  key={suggestedTag}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (!tags.includes(suggestedTag)) {
                      setTags([...tags, suggestedTag]);
                      setIsSaved(false);
                    }
                    setTagInput("");
                    setIsTagSuggestionsOpen(false);
                  }}
                  className="w-full text-left px-2 py-1 rounded-md hover:bg-neutral-800 text-neutral-300 text-[11px] flex items-center justify-between transition-colors"
                >
                  <span>#{suggestedTag}</span>
                  <span className="text-[9px] text-neutral-500">+ add</span>
                </button>
              ))}
            {availableTags.filter(
              (t) =>
                !tags.includes(t) &&
                (!tagInput.trim() ||
                  t.toLowerCase().includes(tagInput.trim().toLowerCase().replace(/^#/, "")))
            ).length === 0 && (
                <div className="px-2 py-2 text-[10px] text-neutral-500 text-center">
                  {tagInput.trim() ? "Press Enter to create" : "No other tags"}
                </div>
              )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex-1 flex flex-col h-full bg-[#0a0a0c] text-neutral-100 overflow-hidden">
      {/* Zen Slim Header Bar */}
      <div className="h-12 border-b border-white/[0.06] bg-[#0c0d10]/70 backdrop-blur-xl px-2.5 sm:px-8 flex items-center justify-between shrink-0 select-none">
        {/* Left: Breadcrumbs & Status */}
        <div className="flex items-center gap-1 sm:gap-2.5 text-xs text-neutral-400 min-w-0 shrink">
          {/* Folder Dropdown Selector */}
          <div className="relative inline-flex items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setIsFolderMenuOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-md hover:bg-white/[0.05] text-neutral-400 hover:text-neutral-200 transition-colors text-xs"
              title="Change Folder"
            >
              <Folder className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              <span className="font-medium text-neutral-300 truncate max-w-[70px] sm:max-w-none">{folder || "General"}</span>
              <ChevronDown className="w-3 h-3 text-neutral-500 shrink-0" />
            </button>

            {isFolderMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-44 bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl z-50 p-1 text-xs backdrop-blur-xl">
                <div className="px-2.5 py-1.5 text-[10px] font-semibold text-neutral-500 uppercase tracking-wider border-b border-neutral-800/60">
                  Assign Folder
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFolder(undefined);
                    setIsFolderMenuOpen(false);
                    setIsSaved(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-neutral-800 flex items-center justify-between text-xs transition-colors ${!folder ? "text-white font-medium bg-neutral-800/50" : "text-neutral-400"
                    }`}
                >
                  <span>General</span>
                  {!folder && <span className="text-neutral-400">✓</span>}
                </button>
                {folders.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setFolder(f);
                      setIsFolderMenuOpen(false);
                      setIsSaved(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-neutral-800 flex items-center justify-between text-xs transition-colors ${folder === f ? "text-white font-medium bg-neutral-800/50" : "text-neutral-400"
                      }`}
                  >
                    <span className="truncate">{f}</span>
                    {folder === f && <span className="text-neutral-400">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="text-neutral-700 hidden sm:inline">/</span>
          <span className="text-neutral-500 font-mono text-[11px] truncate max-w-[100px] sm:max-w-[220px] hidden sm:inline">
            {slug}
          </span>

          {/* Saved Status Indicator */}
          <div className="ml-0.5 sm:ml-2 flex items-center shrink-0">
            {isSaved ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500/70 shrink-0" />
                <span className="hidden sm:inline">Saved</span>
              </span>
            ) : (
              <button
                onClick={handleManualSave}
                title="Click to save (⌘S)"
                className="inline-flex items-center gap-1 text-[11px] text-amber-400/90 hover:text-amber-300 px-1.5 py-0.5 rounded-md hover:bg-amber-500/10 transition-colors"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
                <span className="hidden sm:inline">Unsaved</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: View Mode Toggle & Subtle Actions */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Editor mode */}
          <div className="flex items-center p-0.5 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs shadow-xs shrink-0">
            <button
              onClick={() => setViewMode("edit")}
              className={`px-2.5 py-1 sm:px-3 sm:py-1 rounded-md flex items-center gap-1.5 transition-all text-xs font-medium ${
                viewMode === "edit"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
              aria-pressed={viewMode === "edit"}
              title="Formatted Edit (Ctrl+P)"
            >
              <Edit3 className="w-3.5 h-3.5 shrink-0" />
              <span>Edit</span>
            </button>

            <button
              onClick={() => setViewMode("split")}
              className={`flex px-2.5 py-1 rounded-md items-center gap-1.5 transition-all text-xs font-medium ${
                viewMode === "split"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
              aria-pressed={viewMode === "split"}
              title="Markdown and live preview (Ctrl+P)"
            >
              <Columns className="w-3.5 h-3.5 shrink-0" />
              <span>Split</span>
            </button>


          </div>

          {/* Desktop Divider */}
          <div className="h-4 w-px bg-white/[0.08] mx-0.5 sm:mx-1 hidden sm:block" />

          {/* Desktop Secondary Actions (Publish & Export) */}
          <div className="hidden sm:flex items-center gap-1">
            <button
              onClick={() => onOpenPublish(note)}
              className={`p-1.5 sm:px-2.5 sm:py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors border ${note.is_published
                ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/40"
                : "border-white/[0.06] bg-white/[0.03] text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.06]"
                }`}
              title={note.is_published ? "Manage Published Note" : "Publish Note to Web"}
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{note.is_published ? "Published" : "Publish"}</span>
            </button>

            <button type="button" onClick={() => window.print()} aria-label="Print note" title="Print note"
              className="rounded-lg border border-white/[0.06] p-1.5 text-neutral-400 hover:bg-white/[0.06] hover:text-white">
              <Printer className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={() => downloadFile(`${note.slug}.md`, formatNoteToMarkdown(note))}
              className="p-1.5 rounded-lg border border-white/[0.06] bg-white/[0.03] text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.06] transition-colors"
              title="Download .md File"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Mobile More Options Dropdown (...) */}
          <div className="relative sm:hidden" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setIsMoreMenuOpen((prev) => !prev)}
              className="p-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] text-neutral-300 hover:text-white hover:bg-white/[0.08] transition-colors"
              title="More Actions"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {isMoreMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-48 bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl z-50 p-1 text-xs backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => {
                    onOpenPublish(note);
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-neutral-800 text-neutral-300 flex items-center gap-2 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{note.is_published ? "Published (Manage)" : "Publish to Web"}</span>
                </button>

                <button type="button" onClick={() => {
                  setIsMoreMenuOpen(false);
                  window.print();
                }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-neutral-300 hover:bg-neutral-800">
                  <Printer className="h-3.5 w-3.5" />Print note
                </button>

                <button
                  type="button"
                  onClick={() => {
                    downloadFile(`${note.slug}.md`, formatNoteToMarkdown(note));
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-neutral-800 text-neutral-300 flex items-center gap-2 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-neutral-400" />
                  <span>Download .md File</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Formatting Toolbar (always visible in both Split and Edit modes) */}
      <div
        role="group"
        aria-label="Formatting toolbar"
        className="h-10 border-b border-white/[0.06] bg-[#0c0d10]/90 backdrop-blur-xl px-5 sm:px-8 flex items-center gap-1 text-xs overflow-x-auto shrink-0 select-none"
      >
        {/* Bold, Italic, Strike */}
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.bold}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleBold().run()
              : handleInsertText("**", "**")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.bold)}
          title="Bold (**text**)"
        >
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.italic}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleItalic().run()
              : handleInsertText("*", "*")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.italic)}
          title="Italic (*text*)"
        >
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.strike}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleStrike().run()
              : handleInsertText("~~", "~~")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.strike)}
          title="Strikethrough (~~text~~)"
        >
          <Strikethrough className="w-3.5 h-3.5" />
        </button>

        <div className="h-4 w-px bg-white/[0.08] mx-1 shrink-0" />

        {/* Headings */}
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.h1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleHeading({ level: 1 }).run()
              : handleToggleHeading(1)
          }
          className={`${toolbarBtnClass(viewMode === "edit" && richActive.h1, "px-1.5 py-0.5")} font-bold text-[11px]`}
          title="Heading 1 (#)"
        >
          H1
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.h2}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleHeading({ level: 2 }).run()
              : handleToggleHeading(2)
          }
          className={`${toolbarBtnClass(viewMode === "edit" && richActive.h2, "px-1.5 py-0.5")} font-bold text-[11px]`}
          title="Heading 2 (##)"
        >
          H2
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.h3}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleHeading({ level: 3 }).run()
              : handleToggleHeading(3)
          }
          className={`${toolbarBtnClass(viewMode === "edit" && richActive.h3, "px-1.5 py-0.5")} font-bold text-[11px]`}
          title="Heading 3 (###)"
        >
          H3
        </button>

        <div className="h-4 w-px bg-white/[0.08] mx-1 shrink-0" />

        {/* Lists */}
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.taskList}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleTaskList().run()
              : handleToggleList("task")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.taskList)}
          title="Task Checklist (- [ ])"
        >
          <CheckSquare className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.bulletList}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleBulletList().run()
              : handleToggleList("bullet")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.bulletList)}
          title="Bullet List (-)"
        >
          <List className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.orderedList}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleOrderedList().run()
              : handleToggleList("number")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.orderedList)}
          title="Numbered List (1.)"
        >
          <ListOrdered className="w-3.5 h-3.5" />
        </button>

        <div className="h-4 w-px bg-white/[0.08] mx-1 shrink-0" />

        {/* Insert Elements */}
        <button
          ref={tableButtonRef}
          type="button"
          aria-expanded={isTablePickerOpen}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (isTablePickerOpen) {
              setIsTablePickerOpen(false);
              return;
            }
            const rect = tableButtonRef.current?.getBoundingClientRect();
            if (rect) {
              setTablePickerPos({
                top: rect.bottom + 6,
                left: Math.min(rect.left, window.innerWidth - 220),
              });
            }
            setHoveredGrid({ rows: 3, cols: 3 });
            setIsTablePickerOpen(true);
          }}
          className={toolbarBtnClass(isTablePickerOpen)}
          title="Insert Table (select rows × columns)"
        >
          <Table className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.link}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (viewMode === "edit") {
              if (!richEditor) return;
              const prevUrl = richEditor.getAttributes("link").href as string | undefined;
              const url = window.prompt("Enter link URL:", prevUrl || "https://");
              if (url === null) return;
              if (url === "") {
                richEditor.chain().focus().extendMarkRange("link").unsetLink().run();
              } else if (richEditor.state.selection.empty) {
                richEditor.chain().focus().insertContent(`<a href="${url}">${url}</a>`).run();
              } else {
                richEditor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
              }
            } else {
              handleInsertText("[", "](https://)");
            }
          }}
          className={toolbarBtnClass(viewMode === "edit" && richActive.link)}
          title="Insert Link [title](url)"
        >
          <Link2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().insertContent("[[note]]").run()
              : handleInsertText("[[", "]]")
          }
          className="px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] text-neutral-400 hover:text-white transition-colors font-mono text-[11px]"
          title="Wikilink [[note]]"
        >
          [[ ]]
        </button>
        <button
          ref={imageButtonRef}
          type="button"
          aria-expanded={isImageMenuOpen}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (isImageMenuOpen) {
              setIsImageMenuOpen(false);
              return;
            }
            const rect = imageButtonRef.current?.getBoundingClientRect();
            if (rect) {
              setImageMenuPos({
                top: rect.bottom + 6,
                left: Math.min(rect.left, window.innerWidth - 190),
              });
            }
            setIsImageMenuOpen(true);
          }}
          className={toolbarBtnClass(isImageMenuOpen)}
          title="Insert Image (Upload from device or URL)"
        >
          <ImageIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.blockquote}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleBlockquote().run()
              : handleToggleBlockquote()
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.blockquote)}
          title="Blockquote (>)"
        >
          <Quote className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().insertContent({ type: "sourceBlock", attrs: { source: "> [!NOTE]\n> Callout text" } }).run()
              : handleInsertText("> [!NOTE]\n> ")
          }
          className="px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] text-neutral-400 hover:text-white transition-colors text-[11px] font-medium"
          title="Callout Box"
        >
          Callout
        </button>

        <div className="h-4 w-px bg-white/[0.08] mx-1 shrink-0" />

        {/* Code, Math, Mermaid */}
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.code}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleCode().run()
              : handleInsertText("`", "`")
          }
          className={`${toolbarBtnClass(viewMode === "edit" && richActive.code)} font-mono text-[11px]`}
          title="Inline Code (`code`)"
        >
          <Code className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.codeBlock}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleCodeBlock().run()
              : handleInsertText("\n```javascript\n// Write code here\n```\n")
          }
          className={toolbarBtnClass(viewMode === "edit" && richActive.codeBlock)}
          title="Code Block (```)"
        >
          <Code2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.superscript}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleMark("superscript").run()
              : handleInsertText("<sup>", "</sup>")
          }
          className={`${toolbarBtnClass(viewMode === "edit" && richActive.superscript, "px-1.5 py-0.5")} font-mono text-[11px]`}
          title="Superscript / Power (xⁿ)"
        >
          xⁿ
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "edit" && richActive.subscript}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().toggleMark("subscript").run()
              : handleInsertText("<sub>", "</sub>")
          }
          className={`${toolbarBtnClass(viewMode === "edit" && richActive.subscript, "px-1.5 py-0.5")} font-mono text-[11px]`}
          title="Subscript / Base (xₙ)"
        >
          xₙ
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (viewMode === "edit") {
              if (!richEditor) return;
              const { from, to, empty } = richEditor.state.selection;
              const selected = empty ? "" : richEditor.state.doc.textBetween(from, to, " ").trim();
              richEditor
                .chain()
                .focus()
                .insertContent({ type: "inlineMath", attrs: { latex: selected || "\\sqrt{x}" } })
                .run();
            } else {
              handleInsertText("$\\sqrt{x}$");
            }
          }}
          className="px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] text-neutral-400 hover:text-white transition-colors font-mono text-[11px]"
          title="Inline Math ($...$)"
        >
          √x
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().insertContent({ type: "sourceBlock", attrs: { source: "$$\nE = mc^2\n$$" } }).run()
              : handleInsertText("$$\n", "\n$$")
          }
          className="px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] text-neutral-400 hover:text-white transition-colors font-mono text-[11px]"
          title="LaTeX Block Math ($$)"
        >
          $$
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().insertContent({ type: "sourceBlock", attrs: { source: "```mermaid\ngraph TD\n    A[Start] --> B[Finish]\n```" } }).run()
              : handleInsertText("```mermaid\ngraph TD\n    A[Start] --> B[Finish]\n```\n")
          }
          className="px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] text-neutral-400 hover:text-white transition-colors text-[11px]"
          title="Mermaid Diagram"
        >
          Diagram
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            viewMode === "edit"
              ? richEditor?.chain().focus().setHorizontalRule().run()
              : handleInsertText("\n---\n")
          }
          className="p-1.5 rounded-md hover:bg-white/[0.08] text-neutral-400 hover:text-white transition-colors"
          title="Divider (---)"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {viewMode === "split" ? (
          <div className="flex-1 h-full overflow-y-auto border-b md:border-b-0 md:border-r border-white/[0.06] flex flex-col">
            <div className="max-w-2xl w-full mx-auto px-6 py-8 flex flex-col flex-1">
              <input
                ref={titleInputRef}
                type="text"
                placeholder="Untitled Note"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setSlug(generateSlug(e.target.value));
                  setIsSaved(false);
                }}
                className="w-full bg-transparent text-2xl font-bold text-neutral-100 placeholder-neutral-700 tracking-tight focus:outline-none mb-3"
              />

              {/* Tags in Split View with full Add/Remove capabilities */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 pb-4 border-b border-white/[0.06] mb-5">
                {renderTagsManager()}
              </div>

              <textarea
                ref={textareaRef}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setIsSaved(false);
                  handleContentOrSelectionChange();
                }}
                onClick={handleContentOrSelectionChange}
                onMouseUp={handleContentOrSelectionChange}
                onPaste={handlePaste}
                onKeyUp={(e) => {
                  if (
                    isSlashOpenRef.current &&
                    (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === "Escape" || e.key === "Tab")
                  ) {
                    return;
                  }
                  handleContentOrSelectionChange();
                }}
                onSelect={() => {
                  if (isSlashOpenRef.current) return;
                  handleContentOrSelectionChange();
                }}
                onScroll={() => {
                  if (isSlashOpen) updateSlashPosition();
                  if (isSelectionToolbarOpen) updateSelectionPosition();
                }}
                onKeyDown={handleTextareaKeyDown}
                placeholder="Start writing, or type '/' for commands..."
                className="w-full flex-1 bg-transparent text-neutral-200 font-mono text-[14px] leading-[1.8] resize-none focus:outline-none selection:bg-neutral-700 selection:text-white placeholder-neutral-700 min-h-[350px]"
              />
            </div>
          </div>

        ) : (
          <div className="flex-1 overflow-y-auto">
            <div className="max-w-3xl mx-auto px-6 sm:px-12 py-10 min-h-full flex flex-col">
              {/* Document Title */}
              <input
                ref={titleInputRef}
                type="text"
                placeholder="Untitled Note"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setSlug(generateSlug(e.target.value));
                  setIsSaved(false);
                }}
                className="w-full bg-transparent text-3xl sm:text-4xl font-extrabold text-neutral-100 placeholder-neutral-700 tracking-tight focus:outline-none mb-3"
              />

              {/* Document Metadata Row */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 pb-5 border-b border-white/[0.06]">
                {renderTagsManager()}

                {/* Reading Stats */}
                <div className="ml-auto flex items-center gap-3 text-neutral-500 text-[11px] font-mono">
                  <span>{content.trim() ? content.trim().split(/\s+/).length : 0} words</span>
                  <span>•</span>
                  <span>{Math.max(1, Math.ceil((content.trim() ? content.trim().split(/\s+/).length : 0) / 200))} min read</span>
                </div>
              </div>

              <RichNoteEditor
                initialContent={content}
                noteId={note.id}
                onEditorReady={handleRichEditorReady}
                onSendTaskToTodos={(text, checked) => void handleSendTaskToTodos(null, text, checked)}
                onChange={value => {
                  setContent(value);
                  setIsSaved(false);
                  void syncNoteTasksToTodos(value);
                }}
              />
            </div>
          </div>
        )}
        {/* Right Column: Preview */}
        <div className={viewMode === "split" ? "flex-1 h-full overflow-y-auto bg-[#08080a]/50" : "hidden"}>
          <article data-note-print="" className="max-w-2xl w-full mx-auto px-6 py-8">
            <h1 className="text-2xl font-bold text-neutral-100 tracking-tight mb-3">
              {title || "Untitled Note"}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500 pb-4 border-b border-white/[0.06] mb-6">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-neutral-300 text-[11px]"
                >
                  <span className="text-neutral-500">#</span>
                  <span>{tag}</span>
                </span>
              ))}
            </div>
            <MarkdownRenderer
              content={content}
              onToggleTask={handleToggleTask}
              onSendTaskToTodos={(idx, text, checked) => void handleSendTaskToTodos(idx, text, checked)}
            />
          </article>
        </div>
      </div>

      {/* Notion-Style Slash Command Menu (Phase 2) */}
      <SlashCommandMenu
        isOpen={(viewMode === "split" || viewMode === "edit") && isSlashOpen}
        position={slashPosition}
        query={slashQuery}
        selectedIndex={slashSelectedIndex}
        onSelect={executeSlashCommand}
        onClose={() => setIsSlashOpen(false)}
        onHoverIndex={setSlashSelectedIndex}
      />

      {/* Floating Selection Toolbar (Phase 4) */}
      <FloatingSelectionToolbar
        isOpen={(viewMode === "split" || viewMode === "edit") && isSelectionToolbarOpen}
        position={selectionToolbarPosition}
        onAction={handleSelectionAction}
      />

      {/* Hidden File Input for Device Image Upload */}
      <input
        ref={imageFileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadImageFiles(e.target.files);
          }
          e.target.value = "";
        }}
      />

      {/* Image Insert Popover (Upload from device or URL) */}
      {isImageMenuOpen && (
        <div
          className="image-insert-menu fixed z-50 w-44 rounded-xl border border-neutral-800 bg-neutral-900/95 p-1 text-xs shadow-2xl backdrop-blur-xl select-none"
          style={{ top: imageMenuPos.top, left: imageMenuPos.left }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => {
              setIsImageMenuOpen(false);
              imageFileInputRef.current?.click();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-neutral-200 hover:bg-neutral-800 transition-colors"
          >
            <ImageIcon className="h-3.5 w-3.5 text-indigo-400" />
            <span>Upload from device</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsImageMenuOpen(false);
              if (viewMode === "edit") {
                if (!richEditor) return;
                const url = window.prompt("Enter image URL:", "https://");
                if (url) richEditor.chain().focus().setImage({ src: url }).run();
              } else {
                handleInsertText("![Alt text](", ")");
              }
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-neutral-300 hover:bg-neutral-800 transition-colors"
          >
            <Link2 className="h-3.5 w-3.5 text-neutral-400" />
            <span>Insert image URL</span>
          </button>
        </div>
      )}

      {/* Interactive MS Word-style Table Grid Picker */}
      {isTablePickerOpen && (
        <div
          className="table-grid-picker fixed z-50 rounded-xl border border-neutral-800 bg-neutral-900/95 p-3 shadow-2xl backdrop-blur-xl select-none"
          style={{ top: tablePickerPos.top, left: tablePickerPos.left }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-neutral-300">
            <span>Insert Table</span>
            <span className="font-mono text-indigo-300">
              {hoveredGrid.rows} × {hoveredGrid.cols}
            </span>
          </div>
          <div
            className="grid grid-cols-10 gap-1 touch-none"
            onPointerMove={(e) => {
              const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
              const r = Number(el?.dataset?.row);
              const c = Number(el?.dataset?.col);
              if (r && c) {
                setHoveredGrid({ rows: r, cols: c });
              }
            }}
          >
            {Array.from({ length: 8 }, (_, rowIdx) =>
              Array.from({ length: 10 }, (_, colIdx) => {
                const r = rowIdx + 1;
                const c = colIdx + 1;
                const active = r <= hoveredGrid.rows && c <= hoveredGrid.cols;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    data-row={r}
                    data-col={c}
                    aria-label={`Insert ${r} by ${c} table`}
                    onPointerEnter={() => setHoveredGrid({ rows: r, cols: c })}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setIsDraggingGrid(true);
                      setHoveredGrid({ rows: r, cols: c });
                    }}
                    onPointerUp={(e) => {
                      e.preventDefault();
                      if (isDraggingGrid || (r > 0 && c > 0)) {
                        handleInsertTable(hoveredGrid.rows, hoveredGrid.cols);
                      }
                    }}
                    className={`h-4 w-4 rounded-[3px] border transition-colors ${
                      active
                        ? "border-indigo-400 bg-indigo-500/40"
                        : "border-neutral-700 bg-neutral-950 hover:border-neutral-500"
                    }`}
                  />
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
