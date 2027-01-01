import {
  ArrowRight,
  BookOpenCheck,
  ChevronRight,
  Filter,
  Hand,
  Mail,
  PackageCheck,
  ReceiptText,
  Timer,
  Webhook,
} from 'lucide-react'
import { useState } from 'react'
import { actionLabel, type Rule, topicLabel } from '../shared/domain'
import { format } from './client'

const targets = { reserve: PackageCheck, credit: ReceiptText, reorder: BookOpenCheck, notify: Mail }
export function Canvas({ rule }: { rule: Rule }) {
  const [selected, select] = useState(0)
  const hourly = rule.topic === 'hourly'
  const nodes = [
    {
      id: 'trigger',
      name: hourly ? 'Schedule' : 'Webhook',
      title: topicLabel[rule.topic],
      note: hourly
        ? 'One event per UTC hour. The same interval cannot create another execution.'
        : 'Only signed events pass. Repeated IDs with changed data are rejected.',
      icon: hourly ? Timer : Webhook,
    },
    {
      id: 'filter',
      name: 'Condition',
      title: `At least ${format(rule.minimum)}`,
      note: 'Smaller amounts are recorded as skipped. The rule compares integer cents.',
      icon: Filter,
    },
    ...(rule.review
      ? [
          {
            id: 'approval',
            name: 'Approval',
            title: 'Human review',
            note: 'Delivery waits for a reviewer. Their decision is valid for this generation only.',
            icon: Hand,
          },
        ]
      : []),
    {
      id: 'target',
      name: 'Test action',
      title: actionLabel[rule.action],
      note: 'The local provider stores one effect per run. Delivery retries reuse the same key.',
      icon: targets[rule.action],
    },
  ]
  const active = nodes[selected] ?? nodes[0]
  return (
    <section className="graph" aria-label="Workflow steps">
      <div className="between graph-legend">
        <span>Execution path</span>
        <span>{nodes.length} steps</span>
      </div>
      <div className="chain">
        {nodes.map(({ id, name, title, icon: Icon }, i) => (
          <div key={id} className="leg">
            {i > 0 && (
              <span className="join">
                <ChevronRight />
              </span>
            )}
            <button
              type="button"
              className={`node ${id}`}
              onClick={() => select(i)}
              aria-pressed={selected === i}
            >
              <span className="node-icon">
                <Icon />
              </span>
              <span>
                <small>{name}</small>
                <b>{title}</b>
              </span>
            </button>
          </div>
        ))}
      </div>
      <div className="path-note">
        <ArrowRight />
        <span>
          <strong>{active?.name}</strong> · {active?.note}
        </span>
      </div>
    </section>
  )
}
