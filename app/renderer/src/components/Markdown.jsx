import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { stripWrappingCodeFence } from '../utils/markdown';

marked.setOptions({ gfm: true, breaks: true });

function Markdown({ content, emptyLabel = 'Sin contenido disponible.' }) {
  const html = useMemo(() => {
    const source = stripWrappingCodeFence(content).trim();
    if (!source) return '';
    const rawHtml = marked.parse(source);
    return DOMPurify.sanitize(rawHtml);
  }, [content]);

  if (!html) {
    return <p className="text-panel-empty">{emptyLabel}</p>;
  }

  return <div className="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />;
}

export default Markdown;
