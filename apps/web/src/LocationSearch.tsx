import { useEffect, useId, useRef, useState } from 'react'

export type LocationOption = { id: string; label: string; keywords?: string }

const abbreviations = new Map([
  ['st', 'street'], ['ave', 'avenue'], ['blvd', 'boulevard'], ['rd', 'road'],
  ['sq', 'square'], ['ln', 'lane'], ['dr', 'drive'], ['pl', 'place'],
  ['ct', 'court'], ['pkwy', 'parkway'], ['n', 'north'], ['s', 'south'], ['e', 'east'], ['w', 'west'],
])

function searchTerms(text: string) {
  const words = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) ?? []
  if (words.length === 1 && (words[0] === 'and' || words[0].length === 1)) return words
  return words.filter(word => word !== 'and').map(word => abbreviations.get(word) ?? word)
}

function matchingLocations(options: LocationOption[], query: string) {
  const terms = searchTerms(query)
  if (!terms.length) return options
  const phrase = terms.join(' ')
  const exact: LocationOption[] = [], prefix: LocationOption[] = [], partial: LocationOption[] = []
  for (const option of options) {
    const label = searchTerms(option.label).join(' ')
    if (label === phrase) exact.push(option)
    else if (label.startsWith(phrase)) prefix.push(option)
    else {
      const searchable = option.keywords ? `${label} ${searchTerms(option.keywords).join(' ')}` : label
      if (terms.every(term => searchable.includes(term))) partial.push(option)
    }
  }
  return [...exact, ...prefix, ...partial]
}

export function LocationSearch({ label, placeholder, options, value, disabled, onChange }: {
  label: string
  placeholder: string
  options: LocationOption[]
  value: string
  disabled: boolean
  onChange(id: string): void
}) {
  const id = useId()
  const activeOption = useRef<HTMLLIElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const selected = options.find(option => option.id === value)
  const matches = matchingLocations(options, query)
  const searching = !disabled && open
  const showOptions = searching && matches.length > 0
  const unconfirmed = !disabled && !open && !selected && query.trim() !== ''

  useEffect(() => {
    if (showOptions && active >= 0) activeOption.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active, showOptions])

  function close() {
    setOpen(false)
    setActive(-1)
  }

  function choose(option: LocationOption) {
    if (option.id !== value) onChange(option.id)
    setQuery('')
    close()
  }

  return <div className="location-search">
    <label htmlFor={id}>{label}</label>
    <input
      id={id} type="text" role="combobox" value={selected?.label ?? query} placeholder={placeholder}
      disabled={disabled} autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={160}
      aria-autocomplete="list" aria-expanded={showOptions}
      aria-controls={showOptions ? `${id}-matches` : undefined}
      aria-activedescendant={showOptions && matches[active] ? `${id}-option-${active}` : undefined}
      aria-invalid={unconfirmed || undefined}
      aria-describedby={unconfirmed ? `${id}-hint` : undefined}
      onFocus={event => {
        setOpen(true)
        if (selected) event.currentTarget.select()
      }}
      onClick={() => setOpen(true)}
      onBlur={close}
      onChange={event => {
        setQuery(event.target.value)
        if (value) onChange('')
        setActive(-1)
        setOpen(true)
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        switch (event.key) {
          case 'ArrowDown':
          case 'ArrowUp':
            event.preventDefault()
            setOpen(true)
            if (matches.length) {
              const previous = showOptions ? active : -1
              setActive(event.key === 'ArrowDown' ? (previous + 1) % matches.length
                : (previous <= 0 ? matches.length - 1 : previous - 1))
            }
            break
          case 'Enter': {
            const match = matches[active] ?? (matches.length === 1 ? matches[0] : undefined)
            if (showOptions && match) {
              event.preventDefault()
              choose(match)
            }
            break
          }
          case 'Escape':
            if (searching) {
              event.preventDefault()
              close()
            }
            break
        }
      }}
    />
    {showOptions && <ul id={`${id}-matches`} role="listbox" aria-label={`${label} matches`} className="location-search-popup" onMouseDown={event => event.preventDefault()}>
      {matches.map((option, index) => <li key={option.id} id={`${id}-option-${index}`} role="option"
        aria-selected={active === index} ref={active === index ? activeOption : undefined}
        onClick={() => choose(option)}>
        {option.label}
      </li>)}
    </ul>}
    {searching && !matches.length && <p className="location-search-popup location-search-empty" role="status">No matches. Try a shorter name.</p>}
    {unconfirmed && <p id={`${id}-hint`} className="hint">Choose a match to use this location.</p>}
  </div>
}
