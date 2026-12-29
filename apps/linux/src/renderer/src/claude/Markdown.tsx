// Assistant text as Markdown blocks with inline formatting (ClaudePane.swift MarkdownText): the
// blocks and runs of ChatMarkdown, drawn as React elements (never as HTML).
import type { ReactNode } from 'react';
import { blocks, runs, type ChatBlock, type Run } from '@sage/app-core/chat-markdown';

const SAFE_LINK = /^(https?:|mailto:)/i;

function RunView({ r }: { r: Run }) {
  let node: ReactNode = r.text;
  if (r.code) node = <code>{node}</code>;
  if (r.strong) node = <strong>{node}</strong>;
  if (r.emphasis) node = <em>{node}</em>;
  if (r.strike) node = <s>{node}</s>;
  // Links open in the default browser (the window's open handler); never in the app window.
  if (r.link && SAFE_LINK.test(r.link)) node = <a href={r.link} target="_blank" rel="noreferrer">{node}</a>;
  return <>{node}</>;
}

function Inline({ text }: { text: string }) {
  return <>{runs(text).map((r, i) => <RunView key={i} r={r} />)}</>;
}

function Block({ b }: { b: ChatBlock }) {
  switch (b.kind) {
    case 'paragraph': return <p><Inline text={b.text} /></p>;
    case 'heading': return <p className={b.level <= 2 ? 'md-h1' : 'md-h3'}><Inline text={b.text} /></p>;
    case 'bullet': return <div className="md-item"><span>•</span><span><Inline text={b.text} /></span></div>;
    case 'numbered': return <div className="md-item"><span>{b.number}.</span><span><Inline text={b.text} /></span></div>;
    case 'code': return <pre className="md-code">{b.text}</pre>;
  }
}

export function Markdown({ text }: { text: string }) {
  return <div className="markdown">{blocks(text).map((b, i) => <Block key={i} b={b} />)}</div>;
}
