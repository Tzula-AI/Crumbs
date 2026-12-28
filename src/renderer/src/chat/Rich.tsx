import { memo } from 'react'
import { readBlocks } from './markdown'
import type { Span } from './markdown'
import styles from './Chat.module.css'

function Spans({ spans }: { spans: Span[] }) {
  return <>{spans.map((span, index) => span.bold ? <strong key={index}>{span.text}</strong> : span.text)}</>
}

export const Rich = memo(function Rich({ text }: { text: string }) {
  return <div className={styles.rich}>
    {readBlocks(text).map((block, index) => {
      if (block.kind === 'paragraph') return <p key={index}><Spans spans={block.spans} /></p>
      const List = block.kind === 'numbers' ? 'ol' : 'ul'
      return <List key={index}>{block.rows.map((row, at) => <li key={at}><Spans spans={row} /></li>)}</List>
    })}
  </div>
})
