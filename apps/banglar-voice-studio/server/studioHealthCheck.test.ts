import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBengaliSocialPhotoCard,
  runStudioFullE2ECheck,
} from './studioHealthCheck.ts';

test('generateBengaliSocialPhotoCard produces valid 1280x720 PNG bytes', async () => {
  const result = await generateBengaliSocialPhotoCard({
    cardId: 'unit_test_social_card',
    headlineBn: 'চট্টগ্রাম বন্দরে অটোমেটেড কনটেইনার হ্যান্ডলিংয়ে নতুন রেকর্ড',
    microLabelBn: 'বাংলার ভয়েস · আর্কাইভ ফুটেজ · বাণিজ্য ডেস্ক',
    accentColor: '#D4AF37',
  });
  assert.equal(result.pngSignatureValid, true);
  assert.ok(result.byteLength > 10_000, 'Expected PNG file > 10KB');
  assert.match(result.cardUrl, /^\/api\/media\/unit_test_social_card_broadcast\.png$/);
});

test('runStudioFullE2ECheck verifies all 5 BVAI subsystems cleanly', async () => {
  const report = await runStudioFullE2ECheck();
  assert.equal(report.ok, true);
  assert.equal(report.overallStatus, 'PASS');
  assert.equal(report.checks.length, 5);
  for (const check of report.checks) {
    assert.equal(
      check.status,
      'PASS',
      `Expected ${check.id} PASS, got ${check.status}: ${check.summary}`,
    );
  }
});
