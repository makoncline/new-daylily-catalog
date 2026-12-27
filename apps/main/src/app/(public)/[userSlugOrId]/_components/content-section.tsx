"use client";

import { Editor } from "@/components/editor";
import { type OutputData } from "@editorjs/editorjs";
import { useRef } from "react";
import type EditorJS from "@editorjs/editorjs";

export function getAboutContent(content: string | OutputData | null) {
  if (!content) return null;

  let parsedContent: OutputData;
  if (typeof content === "string") {
    try {
      parsedContent = JSON.parse(content) as OutputData;
    } catch {
      return null;
    }
  } else {
    parsedContent = content;
  }

  if (!Array.isArray(parsedContent?.blocks)) return null;
  const hasContent = parsedContent.blocks.some((block) => {
    const data: unknown = block?.data;
    if (!data || typeof data !== "object") return false;
    if (!("text" in data)) return true;
    return typeof data.text === "string" && data.text.trim().length > 0;
  });
  return hasContent ? parsedContent : null;
}

export function ContentSection({ content }: { content: OutputData }) {
  const editorRef = useRef<EditorJS | null>(null);

  return (
    <div id="about">
      <Editor editorRef={editorRef} initialContent={content} readOnly />
    </div>
  );
}
