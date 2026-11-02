import { describe, expect, it, vi } from 'vitest'
import {
  newsroomHttpStatus,
  newsroomLog,
  newsroomRequestId,
} from '../lib/newsroom-reliability'

describe('newsroom reliability contract', () => {
  it('does not report a failed run as success', () => {
    expect(newsroomHttpStatus('failed')).toBe(500)
    expect(newsroomHttpStatus('partial')).toBe(207)
    expect(newsroomHttpStatus('success')).toBe(200)
  })

  it('preserves a bounded caller request id or creates one', () => {
    expect(newsroomRequestId(new Request('https://example.com', {
      headers: { 'x-request-id': 'cron-test-1' },
    }))).toBe('cron-test-1')
    const generated = newsroomRequestId(new Request('https://example.com'))
    expect(generated).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('logs only structured correlation fields and never credentials', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const payload = newsroomLog({
      request_id: 'req-1',
      run_id: 'run-1',
      stage: 'cron_trigger',
      started_at: Date.now() - 12,
      outcome: 'accepted',
    })
    expect(payload).toMatchObject({
      request_id: 'req-1',
      run_id: 'run-1',
      stage: 'cron_trigger',
      outcome: 'accepted',
    })
    expect(payload).not.toHaveProperty('authorization')
    expect(payload).not.toHaveProperty('secret')
    info.mockRestore()
  })
})
