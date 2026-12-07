"use client";

import { useEffect, useState, type ReactNode } from "react";

function inlineMarkdown(value: string): ReactNode[] {
  const tokens = /(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_)/g;
  const parts = value.split(tokens);
  return parts.filter(Boolean).map((part, index) => {
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      const href = /^(https?:\/\/|mailto:)/i.test(link[2]) ? link[2] : "#";
      return <a key={index} href={href} target={href.startsWith("http") ? "_blank" : undefined} rel={href.startsWith("http") ? "noreferrer" : undefined}>{link[1]}</a>;
    }
    if ((part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__"))) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_"))) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

function renderMarkdown(source: string): ReactNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let code: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(<p key={blocks.length}>{inlineMarkdown(paragraph.join(" "))}</p>);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (!list) return;
    const List = list.ordered ? "ol" : "ul";
    blocks.push(<List key={blocks.length}>{list.items.map((item, index) => <li key={index}>{inlineMarkdown(item)}</li>)}</List>);
    list = null;
  };

  lines.forEach((line) => {
    if (line.trim().startsWith("```")) {
      flushParagraph();
      flushList();
      if (code) {
        blocks.push(<pre key={blocks.length}><code>{code.join("\n")}</code></pre>);
        code = null;
      } else {
        code = [];
      }
      return;
    }
    if (code) {
      code.push(line);
      return;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const Heading = `h${heading[1].length}` as "h1";
      blocks.push(<Heading key={blocks.length}>{inlineMarkdown(heading[2])}</Heading>);
      return;
    }
    const listItem = line.match(/^\s*([-*+]|\d+\.)\s+(.+)$/);
    if (listItem) {
      flushParagraph();
      const ordered = /^\d+\./.test(listItem[1]);
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push(listItem[2]);
      return;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      return;
    }
    flushList();
    paragraph.push(line.trim());
  });

  flushParagraph();
  flushList();
  const remainingCode = code as string[] | null;
  if (remainingCode) blocks.push(<pre key={blocks.length}><code>{remainingCode.join("\n")}</code></pre>);
  return blocks;
}

type Props = {
  role: "admin" | "user";
  endpoint?: string;
  title?: string;
  className?: string;
  emptyMessage?: string;
  hideHeader?: boolean;
};

export default function MarkdownMiniApp({
  role,
  endpoint = "/api/markdown",
  title = "Shared notes",
  className = "card markdown-card",
  emptyMessage = "No shared markdown has been added yet.",
  hideHeader = false
}: Props) {
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState("Loading...");

  useEffect(() => {
    void fetch(endpoint, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Unable to load markdown.");
        setContent(result.content);
        setDraft(result.content);
        setStatus("");
      })
      .catch((error: Error) => setStatus(error.message));
  }, [endpoint]);

  async function save() {
    setStatus("Saving...");
    const response = await fetch(endpoint, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: draft })
    });
    const result = await response.json();
    if (!response.ok) {
      setStatus(result.error ?? "Unable to save markdown.");
      return;
    }
    setContent(result.content);
    setEditing(false);
    setStatus("Saved.");
  }

  return <section className={className}>
    {!hideHeader && <div className="section-heading">
      <div><p className="eyebrow">{title}</p></div>
      {role === "admin" && <button type="button" className="secondary icon-button" aria-label={editing ? `Cancel editing ${title}` : `Edit ${title}`} title={editing ? "Cancel" : "Edit"} onClick={() => { setDraft(content); setEditing((current) => !current); }}>
        <span className="material-symbols-rounded" aria-hidden="true">{editing ? "close" : "edit"}</span>
      </button>}
    </div>}
    {hideHeader && role === "admin" && <div className="markdown-inline-actions">
      <button type="button" className="secondary icon-button" aria-label={editing ? `Cancel editing ${title}` : `Edit ${title}`} title={editing ? "Cancel" : "Edit"} onClick={() => { setDraft(content); setEditing((current) => !current); }}>
        <span className="material-symbols-rounded" aria-hidden="true">{editing ? "close" : "edit"}</span>
      </button>
    </div>}
    {editing ? <div className="markdown-editor">
      <textarea aria-label={`${title} markdown content`} value={draft} onChange={(event) => setDraft(event.target.value)} />
      <div className="markdown-editor-actions">
        <button type="button" className="icon-button" aria-label="Save shared notes" title="Save shared notes" onClick={() => void save()}><span className="material-symbols-rounded" aria-hidden="true">save</span></button>
        {status && <span className="muted">{status}</span>}
      </div>
    </div> : content ? <div className="markdown-content">{renderMarkdown(content)}</div> : <p className="empty">{status || emptyMessage}</p>}
  </section>;
}
