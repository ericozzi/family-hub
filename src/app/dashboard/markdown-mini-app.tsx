"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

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
  const normalizedSource = /:{0,1}-{3,}:{0,1}/.test(source) && source.includes("||")
    ? source.replace(/\|\|/g, "\n")
    : source;
  const lines = normalizedSource.replace(/\r\n?/g, "\n").split("\n");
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

  const splitTableCells = (line: string) => {
    const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
    return trimmed.split("|").map((cell) => cell.trim());
  };
  const isTableSeparator = (line: string) => splitTableCells(line).length > 0
    && splitTableCells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
  const tableAlignment = (cell: string): "left" | "center" | "right" => {
    if (cell.startsWith(":") && cell.endsWith(":")) return "center";
    if (cell.endsWith(":")) return "right";
    return "left";
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (index + 1 < lines.length && line.includes("|") && isTableSeparator(lines[index + 1])) {
      flushParagraph();
      flushList();
      const headers = splitTableCells(line);
      const separators = splitTableCells(lines[index + 1]);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        rows.push(splitTableCells(lines[index]));
        index += 1;
      }
      index -= 1;
      blocks.push(
        <div className="markdown-table-wrap" key={blocks.length}>
          <table>
            <thead>
              <tr>{headers.map((header, cellIndex) => <th
                key={cellIndex}
                style={{ textAlign: tableAlignment(separators[cellIndex] ?? "---") }}
              >{inlineMarkdown(header)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => <tr key={rowIndex}>
                {headers.map((_, cellIndex) => <td
                  key={cellIndex}
                  style={{ textAlign: tableAlignment(separators[cellIndex] ?? "---") }}
                >{inlineMarkdown(row[cellIndex] ?? "")}</td>)}
              </tr>)}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    if (line.trim().startsWith("```")) {
      flushParagraph();
      flushList();
      const codeBlock = code as string[] | null;
      if (codeBlock) {
        blocks.push(<pre key={blocks.length}><code>{codeBlock.join("\n")}</code></pre>);
        code = null;
      } else {
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const Heading = `h${heading[1].length}` as "h1";
      blocks.push(<Heading key={blocks.length}>{inlineMarkdown(heading[2])}</Heading>);
      continue;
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
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }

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
  id?: string;
  className?: string;
  emptyMessage?: string;
  hideHeader?: boolean;
};

export default function MarkdownMiniApp({
  role,
  endpoint = "/api/markdown",
  title = "Shared notes",
  id,
  className = "card markdown-card",
  emptyMessage = "No shared markdown has been added yet.",
  hideHeader = false
}: Props) {
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState("Loading...");
  const skipBlurSave = useRef(false);
  const canEdit = role === "admin";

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

  async function save(source = draft) {
    setStatus("Saving...");
    const response = await fetch(endpoint, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: source })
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

  function beginEditing() {
    if (!canEdit) return;
    setDraft(content);
    setStatus("");
    setEditing(true);
  }

  return <section id={id} className={className}>
    {!hideHeader && <div className="section-heading">
      <div><p className="eyebrow">{title}</p></div>
    </div>}
    {editing ? <div className="markdown-editor">
      <textarea
        autoFocus
        aria-label={`${title} markdown content`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          if (skipBlurSave.current) {
            skipBlurSave.current = false;
            return;
          }
          void save(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            skipBlurSave.current = true;
            setDraft(content);
            setEditing(false);
            setStatus("");
          }
        }}
      />
      {status && <span className="muted markdown-editor-status">{status}</span>}
    </div> : content ? <div
      className={`markdown-content${canEdit ? " markdown-content-editable" : ""}`}
      role={canEdit ? "button" : undefined}
      tabIndex={canEdit ? 0 : undefined}
      aria-label={canEdit ? `Edit ${title}` : undefined}
      onClick={canEdit ? (event) => {
        if ((event.target as HTMLElement).closest("a")) return;
        beginEditing();
      } : undefined}
      onKeyDown={canEdit ? (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          beginEditing();
        }
      } : undefined}
    >{renderMarkdown(content)}</div> : <div
      className={`markdown-empty${canEdit ? " markdown-empty-editable" : ""}`}
      role={canEdit ? "button" : undefined}
      tabIndex={canEdit ? 0 : undefined}
      aria-label={canEdit ? `Add ${title}` : undefined}
      onClick={canEdit ? beginEditing : undefined}
      onKeyDown={canEdit ? (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          beginEditing();
        }
      } : undefined}
    >{status || emptyMessage}</div>}
  </section>;
}
