import type { ReactNode } from 'react';
import { CopyButton } from './contract-list';

const TOKEN = /(\/\/.*$|#.*$)|("[^"]*"|'[^']*')|\b(function|external|returns|struct|event|indexed|const|await|import|from|address|bytes32|uint256|uint64|uint32|uint16|bool|bytes|min|max)\b|\b(\d[\d_.]*(?:e\d+)?)\b/gm;
const KIND = ['', 'is-comment', 'is-string', 'is-key', 'is-num'];

/** Small highlighter for the few Solidity, TypeScript and shell lines in the docs. */
function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of code.matchAll(TOKEN)) {
    if (m.index > at) out.push(code.slice(at, m.index));
    out.push(<span key={m.index} className={KIND[m.slice(1).findIndex(Boolean) + 1]}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  out.push(code.slice(at));
  return out;
}

export function CodeBlock({ title, children }: { title: string; children: string }) {
  return (
    <figure className="code-block">
      <figcaption>{title}<CopyButton text={children} label={`Copy: ${title}`} /></figcaption>
      <pre tabIndex={0}><code>{highlight(children)}</code></pre>
    </figure>
  );
}
