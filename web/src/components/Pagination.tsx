interface Props {
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
  noun?: string
}

/** 1 … 4 5 6 … 12: first, last, and the pages next to the current one. */
function pageNumbers(page: number, pages: number): (number | 'gap')[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages))
  // show a lone hidden page instead of a gap
  if (keep.has(3) && pages >= 3) keep.add(2)
  if (keep.has(pages - 2) && pages >= 3) keep.add(pages - 1)
  const sorted = [...keep].sort((a, b) => a - b)
  const out: (number | 'gap')[] = []
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1] > 1) out.push('gap')
    out.push(n)
  })
  return out
}

export function Pagination({ page, pageSize, total, onPage, noun = 'records' }: Props) {
  if (total === 0) return null
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  const label = total === 1 ? noun.replace(/s$/, '') : noun

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs text-muted">
      <span className="tabular-nums">
        Showing {from}–{to} of {total} {label} · Page {page} of {pages}
      </span>
      {pages > 1 && (
        <nav className="flex flex-wrap items-center gap-1" aria-label="Pages">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
          {pageNumbers(page, pages).map((n, i) => n === 'gap'
            ? <span key={`gap-${i}`} className="px-1">…</span>
            : (
              <button key={n} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined}
                className={`btn btn-sm min-w-7 tabular-nums ${n === page ? 'btn-primary' : ''}`}>
                {n}
              </button>
            ))}
          <button className="btn btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
        </nav>
      )}
    </div>
  )
}
