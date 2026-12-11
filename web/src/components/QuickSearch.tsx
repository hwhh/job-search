import { useEffect, useMemo, useState } from "react"
import { Briefcase, CalendarDays, FileText, Mail, Search, Sparkles, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { search, searchIndex, type Sources, type Target } from "@/lib/search"

const ICON: Record<string, typeof Mail> = { Pipeline: Briefcase, Email: Mail, Suggestions: Sparkles, "Company briefs": FileText, People: Users, Calendar: CalendarDays }
const MAC = /Mac|iPhone|iPad/.test(navigator.platform)

// Cmd+K (Ctrl+K) or the header button: one box that finds cards, mail, people, suggestions, briefs and Calendar items.
// Enter opens the item where it lives.
export function QuickSearch({ sources, onGo }: { sources: Sources; onGo: (t: Target) => void }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey)) return
      e.preventDefault()
      setOpen((o) => !o)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [])
  const index = useMemo(() => searchIndex(sources), [sources])

  return (
    <>
      <Button variant="outline" className="rounded-full text-muted-foreground" aria-label="Search everything" onClick={() => setOpen(true)}>
        <Search /><span className="hidden sm:inline">Search</span><kbd className="hidden rounded border bg-muted px-1.5 font-sans text-[11px] sm:inline">{MAC ? "⌘" : "Ctrl "}K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search" description="Search cards, email, people, suggestions, briefs and Calendar" className="sm:max-w-xl">
        <Results index={index} onGo={(t) => { setOpen(false); onGo(t) }} />
      </CommandDialog>
    </>
  )
}

// Inside the dialog, so the query starts empty on each open and stays put while the dialog fades out.
function Results({ index, onGo }: { index: ReturnType<typeof searchIndex>; onGo: (t: Target) => void }) {
  const [q, setQ] = useState("")
  const groups = useMemo(() => search(index, q), [index, q])
  return (
    <Command shouldFilter={false} loop>
      <CommandInput placeholder="Company, role, person, topic…" value={q} onValueChange={setQ} />
      <CommandList className="max-h-[min(28rem,60vh)]">
        <CommandEmpty>{q.trim() ? `Nothing matches "${q.trim()}".` : "Type to search cards, email, people, suggestions, briefs and calendar."}</CommandEmpty>
        {groups.map((g) => {
          const Icon = ICON[g.name]
          return (
            <CommandGroup key={g.name} heading={g.total > g.hits.length ? `${g.name} · ${g.hits.length} of ${g.total}` : g.name}>
              {g.hits.map((h) => (
                <CommandItem key={h.key} value={h.key} onSelect={() => onGo(h.target)} className="items-start">
                  <Icon className="mt-0.5 text-muted-foreground" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-medium">{h.title}</span>
                    {h.detail && <span className="truncate text-xs text-muted-foreground">{h.detail}</span>}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )
        })}
      </CommandList>
    </Command>
  )
}
