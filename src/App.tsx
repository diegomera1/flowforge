import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArchiveX,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock3,
  GitBranch,
  History,
  Pause,
  PenLine,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { type Rule, type Run, type Session, stateLabel, states } from '../shared/domain'
import { Canvas } from './Canvas'
import { api, cache, copyRule, refresh, update } from './client'
import { Fault, RuleEditor, Simulator, triggerIcons } from './Parts'
import { RunList, Timeline } from './Timeline'

const tabs = [
  {
    id: 'workflows',
    name: 'Workflows',
    icon: GitBranch,
    subtitle: 'Choose a rule to inspect or send a test event.',
  },
  {
    id: 'runs',
    name: 'Runs',
    icon: History,
    subtitle: 'Follow delivery attempts from signed input to recorded effect.',
  },
  {
    id: 'approvals',
    name: 'Approvals',
    icon: ShieldCheck,
    subtitle: 'Review the captured inputs before authorizing a sensitive action.',
  },
  {
    id: 'failures',
    name: 'Dead letters',
    icon: ArchiveX,
    subtitle: 'Inspect exhausted attempts and replay after provider recovery.',
  },
] as const
type Tab = (typeof tabs)[number]['id']
type Panel =
  | { kind: 'new' }
  | { kind: 'edit'; rule: Rule }
  | { kind: 'simulate'; rule: Rule }
  | { kind: 'run'; id: string }
type Response = {
  runs: Run[]
  next: string | null
  stats: { total: number; completed: number; waiting: number; dead: number; effects: number }
}

function Library({
  rules,
  selected,
  pick,
  create,
}: {
  rules: Rule[]
  selected: string
  pick: (rule: string) => void
  create?: () => void
}) {
  return (
    <aside aria-label="Workflow library" className="library panel">
      <div className="between library-heading">
        <h2>
          My workflows <span>{rules.length}</span>
        </h2>
        {create && (
          <button type="button" className="icon orange" aria-label="New workflow" onClick={create}>
            <Plus />
          </button>
        )}
      </div>
      <div className="rule-list">
        {rules.map((rule) => {
          const Icon = triggerIcons[rule.topic]
          return (
            <button
              type="button"
              className="rule"
              key={rule.id}
              aria-pressed={rule.id === selected}
              onClick={() => pick(rule.id)}
            >
              <span className="rule-icon">
                <Icon />
              </span>
              <span className="rule-label">
                <b>{rule.name}</b>
                <small>
                  <i className={rule.enabled ? 'on' : 'off'} />
                  {rule.enabled ? 'Active' : 'Paused'} · v{rule.version}
                </small>
              </span>
              <ChevronRight />
            </button>
          )
        })}
        {rules.length === 0 && <p className="hint">Create the first workflow to begin.</p>}
      </div>
      {create && (
        <button type="button" className="secondary add-rule" onClick={create}>
          <Plus />
          Create workflow
        </button>
      )}
    </aside>
  )
}

function Studio({ session }: { session: Session }) {
  const [view, setView] = useState<Tab>('workflows')
  const [selected, select] = useState('reserve')
  const [panel, open] = useState<Panel | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [ruleFilter, setRuleFilter] = useState('')
  const [cursors, page] = useState<string[]>([])
  const [message, say] = useState('')
  const [fresh, setFresh] = useState(true)
  const operator = session.role === 'operator'
  const rules = useQuery({
    queryKey: ['rules'],
    queryFn: ({ signal }) => api<{ rules: Rule[] }>('rules', { signal }),
    refetchInterval: 8000,
  })
  const list = rules.data?.rules ?? []
  const current = list.find((r) => r.id === selected) ?? list[0]
  const tab = tabs.find((t) => t.id === view) ?? tabs[0]
  const studio = view === 'workflows'
  const filters = new URLSearchParams()
  if (studio && current) {
    filters.set('rule', current.id)
    filters.set('limit', '6')
  }
  if (!studio) {
    if (search) filters.set('q', search)
    if (ruleFilter) filters.set('rule', ruleFilter)
    const before = cursors.at(-1)
    if (before) filters.set('before', before)
    const state = view === 'approvals' ? 'waiting' : view === 'failures' ? 'dead' : status
    if (state) filters.set('status', state)
  }
  const filterKey = filters.toString()
  const runs = useQuery({
    queryKey: ['runs', filterKey],
    queryFn: ({ signal }) => api<Response>(`runs?${filterKey}`, { signal }),
    refetchInterval: fresh ? 2000 : false,
    enabled: !!rules.data,
    retry: 1,
  })
  const stats = runs.data?.stats
  const changePersona = useMutation({
    mutationFn: () => update<Session>(session, 'session', { role: operator ? 'reviewer' : 'operator' }),
    onSuccess: async (s) => {
      cache.setQueryData(['session'], s)
      await refresh()
    },
  })
  const toggle = useMutation({
    mutationFn: (r: Rule) =>
      update(
        session,
        `rules/${r.id}`,
        { fields: { ...copyRule(r), enabled: !r.enabled }, version: r.version },
        'PUT',
      ),
    onSettled: refresh,
  })
  const recover = useMutation({
    mutationFn: () => update<{ requested: number }>(session, 'recover', {}),
    onSuccess: async (r) => {
      say(
        r.requested === 1 ? '1 pending delivery checked.' : `${r.requested} pending deliveries checked.`,
      )
      await refresh()
    },
  })
  function navigate(id: Tab, rule = '') {
    setView(id)
    setStatus('')
    setSearch('')
    setQuery('')
    setRuleFilter(rule)
    page([])
    say('')
  }
  function showRun(id: string) {
    open({ kind: 'run', id })
  }
  function close() {
    open(null)
  }
  function saved(id: string) {
    select(id)
    close()
  }
  useEffect(() => {
    const timeout = setTimeout(() => {
      setSearch(query.trim())
      page([])
    }, 280)
    return () => clearTimeout(timeout)
  }, [query])
  return (
    <>
      <a href="#workspace" className="skip">
        Skip to workspace
      </a>
      <header>
        <div className="frame top">
          <span className="brand">
            <img alt="" width={36} height={36} src="/forge.svg" />
            FlowForge
          </span>
          <nav aria-label="Studio views">
            {tabs.map(({ id, name, icon: Icon }) => (
              <button
                type="button"
                key={id}
                onClick={() => navigate(id)}
                aria-current={id === view ? 'page' : undefined}
              >
                <Icon />
                {name}
                {id === 'approvals' && !!stats?.waiting && (
                  <span className="counter">{stats.waiting}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="persona">
            <UserRound />
            <select
              aria-label="Demo role"
              value={session.role}
              disabled={changePersona.isPending}
              onChange={() => changePersona.mutate()}
            >
              <option value="operator">Operator</option>
              <option value="reviewer">Reviewer</option>
            </select>
            <ChevronDown />
          </div>
        </div>
      </header>
      <main id="workspace" className="frame">
        <div className="intro">
          <div>
            <p className="kicker">
              <CircleDot /> Local workspace <span>/</span> Demo integrations
            </p>
            <h1>{studio ? 'Automation studio' : tab.name}</h1>
            {!studio && <p>{tab.subtitle}</p>}
          </div>
          <section className="stats" aria-label="Workspace totals">
            {(
              [
                ['Runs', stats?.total, 'runs'],
                ['Succeeded', stats?.completed, 'runs'],
                ['For review', stats?.waiting, 'approvals'],
                ['Dead letters', stats?.dead, 'failures'],
              ] as const
            ).map(([name, n, target]) => (
              <button
                type="button"
                key={name}
                onClick={() => {
                  navigate(target)
                  if (name === 'Succeeded') setStatus('succeeded')
                }}
              >
                <span>{name}</span>
                <b>{n ?? '–'}</b>
              </button>
            ))}
          </section>
        </div>
        <Fault
          error={rules.error || runs.error || toggle.error || recover.error || changePersona.error}
        />
        {!operator && (
          <div className="note">
            <ShieldCheck />
            Reviewer view · Inspect runs to approve or reject pending actions.
          </div>
        )}
        {studio && (
          <div className="editor">
            <Library
              rules={list}
              selected={current?.id ?? ''}
              pick={select}
              create={operator ? () => open({ kind: 'new' }) : undefined}
            />
            {current && (
              <article className="panel board">
                <div className="between board-head">
                  <div>
                    <div className="rule-state">
                      <i className={current.enabled ? 'on' : 'off'} />
                      {current.enabled ? 'Active' : 'Paused'} <span>·</span> Version {current.version}
                    </div>
                    <h2>{current.name}</h2>
                  </div>
                  {operator && (
                    <div className="tools">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => open({ kind: 'edit', rule: current })}
                      >
                        <PenLine />
                        Edit
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate(current)}
                      >
                        {current.enabled ? (
                          <>
                            <Pause />
                            Pause
                          </>
                        ) : (
                          <>
                            <Play />
                            Resume
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={!current.enabled}
                        onClick={() => open({ kind: 'simulate', rule: current })}
                      >
                        {current.topic === 'hourly' ? (
                          <>
                            <Clock3 />
                            Trigger now
                          </>
                        ) : (
                          <>
                            <Send />
                            Send test event
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
                <Canvas key={`${current.id}-${current.version}`} rule={current} />
                <div className="between section-title">
                  <h3>Recent runs</h3>
                  <button className="link" type="button" onClick={() => navigate('runs', current.id)}>
                    All runs for this workflow
                    <ArrowRight />
                  </button>
                </div>
                {runs.isPending ? (
                  <p className="hint" role="status">
                    Reading runs…
                  </p>
                ) : (
                  <RunList rows={runs.data?.runs ?? []} inspect={showRun} />
                )}
              </article>
            )}
          </div>
        )}
        {!studio && (
          <section className="panel browser" aria-label={tab.name}>
            <div className="between filters">
              <label className="search">
                <Search />
                <input
                  type="search"
                  aria-label="Search runs"
                  maxLength={80}
                  placeholder="Reference, event or workflow"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                aria-label="Filter by workflow"
                value={ruleFilter}
                onChange={(e) => {
                  page([])
                  setRuleFilter(e.target.value)
                }}
              >
                <option value="">All workflows</option>
                {list.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              {view === 'runs' && (
                <select
                  aria-label="Filter by status"
                  value={status}
                  onChange={(e) => {
                    page([])
                    setStatus(e.target.value)
                  }}
                >
                  <option value="">All statuses</option>
                  {states.map((s) => (
                    <option value={s} key={s}>
                      {stateLabel[s]}
                    </option>
                  ))}
                </select>
              )}
              {operator && view !== 'approvals' && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => recover.mutate()}
                  disabled={recover.isPending}
                >
                  <RefreshCw />
                  Check pending work
                </button>
              )}
            </div>
            {message && (
              <div role="status" className="hint">
                {message}
              </div>
            )}
            {runs.isPending ? (
              <p className="hint" role="status">
                Reading runs…
              </p>
            ) : (
              <RunList rows={runs.data?.runs ?? []} inspect={showRun} />
            )}
            {(!!cursors.length || !!runs.data?.next) && (
              <div className="between pager">
                <button
                  className="secondary"
                  type="button"
                  disabled={!cursors.length}
                  onClick={() => page(cursors.slice(0, -1))}
                >
                  <ArrowLeft />
                  Newer
                </button>
                <span>Page {cursors.length + 1}</span>
                <button
                  className="secondary"
                  type="button"
                  disabled={!runs.data?.next}
                  onClick={() => {
                    const next = runs.data?.next
                    if (next) page([...cursors, next])
                  }}
                >
                  Older
                  <ArrowRight />
                </button>
              </div>
            )}
          </section>
        )}
        <footer className="between">
          <span>Local simulation · No emails, charges or external deliveries</span>
          <button type="button" aria-pressed={fresh} onClick={() => setFresh(!fresh)}>
            <RefreshCw />
            Auto-refresh {fresh ? 'on' : 'off'}
          </button>
        </footer>
      </main>
      {panel?.kind === 'new' && <RuleEditor close={close} session={session} onSaved={saved} />}
      {panel?.kind === 'edit' && (
        <RuleEditor close={close} session={session} current={panel.rule} onSaved={saved} />
      )}
      {panel?.kind === 'simulate' && (
        <Simulator close={close} session={session} rule={panel.rule} show={showRun} />
      )}
      {panel?.kind === 'run' && (
        <Timeline
          key={panel.id}
          id={panel.id}
          close={close}
          session={session}
          switchRole={() => changePersona.mutate()}
        />
      )}
    </>
  )
}
export default function App() {
  const identity = useQuery({
    queryKey: ['session'],
    queryFn: () => api<Session>('session'),
    staleTime: Infinity,
  })
  return identity.data ? (
    <Studio session={identity.data} />
  ) : (
    <main className="frame pt-12">
      <h1>FlowForge</h1>
      {identity.isPending ? (
        <p role="status">Opening studio…</p>
      ) : (
        <>
          <Fault error={identity.error} />
          <button className="secondary mt-4" type="button" onClick={() => identity.refetch()}>
            Retry
          </button>
        </>
      )}
    </main>
  )
}
