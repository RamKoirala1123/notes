"use client";

import { useEffect, useRef, useState } from "react";
import { Mark, Node, type Editor, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from "@tiptap/react";
import { Trash2 } from "lucide-react";
import katex from "katex";
import "katex/dist/katex.min.css";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Image from "@tiptap/extension-image";
import { MarkdownManager } from "@tiptap/markdown";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { Nodes } from "mdast";
import { MarkdownRenderer } from "./MarkdownRenderer";

// Keep constructs with no rich-text equivalent intact for the Markdown editor.
const sourceBlock = Node.create({
  name: "sourceBlock",
  group: "block",
  atom: true,
  addAttributes: () => ({ source: { default: "" } }),
  renderHTML: ({ node }) => ["pre", {}, node.attrs.source],
  addNodeView: () => ReactNodeViewRenderer(({ node }) => (
    <NodeViewWrapper contentEditable={false} title="Edit this Markdown block in Split mode">
      {node.attrs.source.startsWith("---") || /^\[.+?\]:/.test(node.attrs.source)
        ? <pre className="whitespace-pre-wrap text-sm">{node.attrs.source}</pre>
        : <MarkdownRenderer content={node.attrs.source} />}
    </NodeViewWrapper>
  )),
  renderMarkdown: node => node.attrs?.source ?? "",
});

const inlineMath = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ latex: { default: "\\sqrt{x}" } }),
  parseHTML: () => [{ tag: "span[data-inline-math]" }],
  renderHTML: ({ node }) => ["span", { "data-inline-math": node.attrs.latex }, `$${node.attrs.latex}$`],
  addNodeView: () =>
    ReactNodeViewRenderer(({ node, updateAttributes, editor }) => {
      const html = katex.renderToString(String(node.attrs.latex || "\\sqrt{x}"), {
        throwOnError: false,
        displayMode: false,
      });
      return (
        <NodeViewWrapper
          as="span"
          contentEditable={false}
          title="Click to edit math formula"
          onClick={() => {
            if (!editor.isEditable) return;
            const next = window.prompt("Edit LaTeX math:", String(node.attrs.latex || ""));
            if (next !== null && next.trim()) {
              updateAttributes({ latex: next.trim() });
            }
          }}
          className="inline-block cursor-pointer rounded px-1 py-0.5 align-baseline hover:bg-indigo-500/15"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }),
  renderMarkdown: (node) => `$${node.attrs?.latex ?? ""}$`,
});

const superscriptMark = Mark.create({
  name: "superscript",
  excludes: "subscript",
  parseHTML: () => [{ tag: "sup" }],
  renderHTML: () => ["sup", 0],
  renderMarkdown: (node, h) => `<sup>${h.renderChildren(node)}</sup>`,
});

const subscriptMark = Mark.create({
  name: "subscript",
  excludes: "superscript",
  parseHTML: () => [{ tag: "sub" }],
  renderHTML: () => ["sub", 0],
  renderMarkdown: (node, h) => `<sub>${h.renderChildren(node)}</sub>`,
});

const extensions = [
  StarterKit.configure({ link: { openOnClick: false }, trailingNode: false }),
  TableKit, TaskList, TaskItem.configure({ nested: true }), Image.configure({ inline: true }),
  inlineMath, superscriptMark, subscriptMark, sourceBlock,
];
const markdown = new MarkdownManager({ extensions });
const parser = unified().use(remarkParse).use(remarkFrontmatter).use(remarkGfm).use(remarkMath);
const specialNodes = new Set(["yaml", "html", "math", "inlineMath", "definition", "linkReference",
  "imageReference", "footnoteDefinition", "footnoteReference"]);

function needsSource(node: Nodes): boolean {
  if (specialNodes.has(node.type)) return true;
  if (node.type === "code") return !!node.meta || node.lang === "mermaid";
  if (node.type === "text") return /\[\[|^\[?!\s*(?:note|warning|tip|important|caution|info|callout)\b/i.test(node.value);
  return "children" in node && node.children.some(needsSource);
}

function readDocument(source: string) {
  const blocks: JSONContent[] = [];
  const originals: string[] = [];
  for (const block of parser.parse(source).children) {
    const raw = source.slice(block.position!.start.offset, block.position!.end.offset);
    const parsed = needsSource(block) ? [] : markdown.parse(raw).content ?? [];
    blocks.push(parsed.length === 1 ? parsed[0] : { type: "sourceBlock", attrs: { source: raw } });
    originals.push(raw);
  }
  return { doc: { type: "doc", content: blocks.length ? blocks : [{ type: "paragraph" }] }, originals };
}

export default function RichNoteEditor({ initialContent, onChange, onEditorReady }: {
  initialContent: string;
  onChange: (markdown: string) => void;
  onEditorReady?: (editor: Editor | null) => void;
}) {
  const [initial] = useState(() => readDocument(initialContent));
  const originalBlocks = useRef(new WeakMap<object, string>());
  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    content: initial.doc,
    editorProps: { attributes: {
      class: "markdown-body rich-note-body min-h-72 outline-none py-3",
      role: "textbox", "aria-label": "Note body", "aria-multiline": "true",
    } },
    onCreate: ({ editor }) => {
      editor.state.doc.forEach((node, _offset, index) => {
        if (index < initial.originals.length) originalBlocks.current.set(node, initial.originals[index]);
      });
    },
    onUpdate: ({ editor }) => {
      const blocks: string[] = [];
      editor.state.doc.forEach(node => {
        const raw = originalBlocks.current.get(node) ?? markdown.serialize({ type: "doc", content: [node.toJSON()] });
        originalBlocks.current.set(node, raw);
        blocks.push(raw);
      });
      onChange(blocks.join("\n\n"));
    },
  });
  const isInTable = useEditorState({
    editor,
    selector: ({ editor }) => Boolean(editor?.isActive("table")),
  });

  useEffect(() => {
    onEditorReady?.(editor ?? null);
    return () => onEditorReady?.(null);
  }, [editor, onEditorReady]);

  if (!editor) return null;

  const tableActionClass =
    "rounded px-2 py-1 text-[11px] font-medium text-neutral-300 hover:bg-white/[0.08] hover:text-white transition-colors";

  return (
    <div className="mt-4 min-w-0">
      {isInTable && (
        <div
          role="group"
          aria-label="Table controls"
          className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-1 rounded-lg border border-neutral-800 bg-neutral-900/95 px-2 py-1.5 backdrop-blur-md shadow-md select-none"
        >
          <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
            Table
          </span>
          <div className="h-3.5 w-px bg-neutral-800 mx-0.5" />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().addRowBefore().run()}
            className={tableActionClass}
            title="Add row above"
          >
            + Row Above
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().addRowAfter().run()}
            className={tableActionClass}
            title="Add row below"
          >
            + Row Below
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteRow().run()}
            className={tableActionClass}
            title="Delete current row"
          >
            − Row
          </button>
          <div className="h-3.5 w-px bg-neutral-800 mx-0.5" />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().addColumnBefore().run()}
            className={tableActionClass}
            title="Add column left"
          >
            + Col Left
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().addColumnAfter().run()}
            className={tableActionClass}
            title="Add column right"
          >
            + Col Right
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteColumn().run()}
            className={tableActionClass}
            title="Delete current column"
          >
            − Col
          </button>
          <div className="h-3.5 w-px bg-neutral-800 mx-0.5" />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteTable().run()}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-rose-400 hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
            title="Delete table"
          >
            <Trash2 className="h-3 w-3" />
            <span>Delete</span>
          </button>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
