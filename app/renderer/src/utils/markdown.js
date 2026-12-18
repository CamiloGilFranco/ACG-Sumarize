// Algunos resumenes se generaron con todo el markdown dentro de un bloque ```markdown ... ```
// (opcionalmente debajo del titulo "# Resumen"). Se desenvuelve para mostrarlo con formato.
// Mantener en sincronia con stripWrappingCodeFence en app/main/services/rag.service.js.
const WRAPPED = /^(\s*#[^\n]*\r?\n\s*)?```(markdown|md)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/;

export function stripWrappingCodeFence(text) {
  const source = String(text || '');
  const match = WRAPPED.exec(source);
  if (!match) return source;
  const [, heading = '', language, inner] = match;
  if (!language && inner.includes('```')) return source;
  return `${heading}${inner.trim()}\n`;
}
