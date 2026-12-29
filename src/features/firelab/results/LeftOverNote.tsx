/** What becomes of income that is not spent. */
export function LeftOverNote({ lines }: { lines: string[] }) {
  return <p className="wrap-break-word">{lines.join(' ')}</p>
}
