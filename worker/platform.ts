import type { Notice, Payload, Role, Run } from '../shared/domain'
export interface Bindings {
  DB: D1Database
  INPUTS: R2Bucket
  PIPELINE: Workflow<Payload>
  INBOX: Queue<Notice>
  DEAD: Queue<Notice>
  LOCAL_DEMO: string
  WEBHOOK_SECRET: string
}
export type Service = { Bindings: Bindings; Variables: { role: Role } }
export class Fault extends Error {
  constructor(
    public code: string,
    public status: number = 422,
  ) {
    super(code)
  }
}
export function instanceId(p: Payload) {
  return `run-${p.runId}-${p.generation}`
}
export const columns = `SELECT r.*,e.reference,e.amount,e.topic,e.source,
 (SELECT COUNT(*) FROM attempts a WHERE a.run_id=r.id) attempts,
 (SELECT COUNT(*) FROM effects x WHERE x.run_id=r.id) effects,
 (SELECT reason FROM failures f WHERE f.run_id=r.id AND f.generation=r.generation) failure
 FROM runs r JOIN events e ON r.event_id=e.id`
export const readRun = async (db: D1Database, id: string) => {
  const run = await db.prepare(`${columns} WHERE r.id=?`).bind(id).first<Run>()
  if (!run) throw new Fault('not_found', 404)
  return run
}
