"use client";

import { useEffect, useRef, useState } from "react";
import { Node, type Editor, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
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

const extensions = [
  StarterKit.configure({ link: { openOnClick: false }, trailingNode: false }),
  TableKit, TaskList, TaskItem.configure({ nested: true }), Image.configure({ inline: true }), sourceBlock,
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
  useEffect(() => {
    onEditorReady?.(editor ?? null);
    return () => onEditorReady?.(null);
  }, [editor, onEditorReady]);

  if (!editor) return null;

  return (
    <div className="mt-4 min-w-0">
      <EditorContent editor={editor} />
    </div>
  );
}
