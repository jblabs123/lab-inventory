interface Props {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
}

/** Text search with a Clear button. */
export function SearchBox({ value, onChange, placeholder, className = 'max-w-xs' }: Props) {
  return (
    <div className={`relative w-full ${className}`}>
      <input className="input pr-14" placeholder={placeholder} aria-label={placeholder ?? 'Search'}
        value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange('') } }} />
      {value && (
        <button type="button" onClick={() => onChange('')}
          className="absolute inset-y-0 right-1 my-auto h-6 rounded px-2 text-xs text-muted hover:bg-paper hover:text-ink">
          Clear
        </button>
      )}
    </div>
  )
}
