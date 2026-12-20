from pathlib import Path

def patch(rel, old, new):
    p = Path(rel)
    s = p.read_text(encoding='utf-8')
    assert old in s, f'MISS in {rel}: {old[:70]!r}'
    assert s.count(old) == 1, f'MULTI in {rel}: {old[:70]!r}'
    p.write_text(s.replace(old, new, 1), encoding='utf-8')

patch(
    'apps/banglar-voice-studio/server.ts',
    """        console.error(`[autopilot] ${tenantId} ${cadenceType} failed: ${safeMsg}`);
        updateSchedulerRun(
          cadenceType,
          'AUTOPILOT_FALLBACK_NOTE',
          safeMsg,
          tenantId,
        );""",
    """        console.error(`[autopilot] ${tenantId} ${cadenceType} failed: ${safeMsg}`);
        updateSchedulerRun(
          cadenceType,
          'AUTOPILOT_FALLBACK_NOTE',
          safeMsg,
          tenantId,
          isPeakSlot ? bdtSlotKey : undefined,
        );""",
)

patch(
    'apps/banglar-voice-studio/server/memory.ts',
    """    const cloudSocialLogs = await fetchTableRowsFromCloud<Record<string, unknown>>(""",
    """    const cloudSubmissions = await fetchTableRowsFromCloud<Record<string, unknown>>(
      'field_submissions',
      100,
      safeTenantId,
    );
    if (cloudSubmissions && cloudSubmissions.length > 0) {
      const hydrateSubStmt = db.prepare(
        `INSERT OR REPLACE INTO field_submissions (
          id, tenant_id, reporter_name, location_bn, headline_bn, summary_bn, source_citation,
          visual_type, mandatory_screen_label_bn, license_verified, license_proof_url, tasl_credit,
          exif_verified, exif_summary, c2pa_status, phash_hex, image_preview_url, policy_passed,
          policy_violations_json, review_status, reviewed_by_role, reviewed_at_utc, review_note,
          created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const s of cloudSubmissions) {
        const sid = String(s.id ?? '').trim();
        if (!sid) continue;
        const rs = String(s.review_status ?? 'pending_review');
        const safeReviewStatus = rs === 'approved' || rs === 'rejected' ? rs : 'pending_review';
        hydrateSubStmt.run(
          sid, safeTenantId, String(s.reporter_name ?? ''), String(s.location_bn ?? ''),
          String(s.headline_bn ?? ''), String(s.summary_bn ?? ''), String(s.source_citation ?? ''),
          String(s.visual_type ?? 'archive'),
          s.mandatory_screen_label_bn ? String(s.mandatory_screen_label_bn) : null,
          s.license_verified === false ? 0 : 1, String(s.license_proof_url ?? ''),
          String(s.tasl_credit ?? ''), s.exif_verified === false ? 0 : 1,
          String(s.exif_summary ?? ''), s.c2pa_status === 'valid' ? 'valid' : 'absent',
          String(s.phash_hex ?? ''), String(s.image_preview_url ?? ''),
          s.policy_passed === false ? 0 : 1,
          JSON.stringify(Array.isArray(s.policy_violations_json) ? s.policy_violations_json : []),
          safeReviewStatus,
          s.reviewed_by_role ? String(s.reviewed_by_role) : null,
          s.reviewed_at_utc ? Number(s.reviewed_at_utc) || null : null,
          s.review_note ? String(s.review_note) : null,
          Number(s.created_at_utc) || Date.now(),
        );
      }
    }

    const cloudSocialLogs = await fetchTableRowsFromCloud<Record<string, unknown>>(""",
)
print('PART4 PATCH OK')
