import { randomUUID } from 'node:crypto'

export type NewsroomOutcome = 'accepted' | 'processed' | 'retried' | 'failed' | 'published'

export function newsroomRequestId(request: Request): string {
  const supplied = request.headers.get('x-request-id')?.trim()
  return supplied && supplied.length <= 128 ? supplied : randomUUID()
}

export function newsroomHttpStatus(status: 'success' | 'partial' | 'failed'): number {
  if (status === 'failed') return 500
  if (status === 'partial') return 207
  return 200
}

export function newsroomLog(event: {
  request_id: string
  run_id?: string
  job_id?: string
  stage: string
  attempt?: number
  started_at: number
  outcome: NewsroomOutcome
  error_code?: string
}) {
  const elapsed_ms = Math.max(0, Date.now() - event.started_at)
  const payload = {
    request_id: event.request_id,
    ...(event.run_id ? { run_id: event.run_id } : {}),
    ...(event.job_id ? { job_id: event.job_id } : {}),
    stage: event.stage,
    ...(event.attempt === undefined ? {} : { attempt: event.attempt }),
    elapsed_ms,
    outcome: event.outcome,
    ...(event.error_code ? { error_code: event.error_code } : {}),
  }
  if (event.outcome === 'failed') console.error('[newsroom]', payload)
  else console.info('[newsroom]', payload)
  return payload
}
