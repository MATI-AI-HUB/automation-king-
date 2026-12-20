import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditCleanRoomIpBoundaries,
  checkRolePermission,
  DEFAULT_RBAC_ROLES,
  evaluateEditorialPolicyGate,
} from './policyGate.ts';

test('blocks publishing when licenseVerified is false or licenseProofUrl is missing', () => {
  const res = evaluateEditorialPolicyGate({
    headline: 'ঢাকা বন্দর বাণিজ্য আপডেট',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/desk/port',
    visualType: 'archive',
    mandatoryScreenLabelBn: 'আর্কাইভ ফুটেজ',
    licenseVerified: false,
    licenseProofUrl: '',
    taslCredit: 'Port Dawn | Staff | Wikimedia Commons | CC-BY-4.0',
    exifVerified: true,
    c2paStatus: 'absent',
  });
  assert.equal(res.allowed, false);
  assert.ok(res.violations.some((v) => v.includes('Unlicensed visual blocked')));
});

test('blocks publishing when TASL credit lacks 4 pipe-separated parts', () => {
  const res = evaluateEditorialPolicyGate({
    headline: 'রপ্তানি খাতে প্রবৃদ্ধি',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/desk/export',
    visualType: 'stock',
    mandatoryScreenLabelBn: 'প্রতীকী ছবি',
    licenseVerified: true,
    licenseProofUrl: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
    taslCredit: 'Incomplete Credit Only',
    exifVerified: false,
    c2paStatus: 'absent',
  });
  assert.equal(res.allowed, false);
  assert.ok(res.violations.some((v) => v.includes('Incomplete TASL credit')));
});

test('blocks non-exact visual when mandatory Bangla screen label is missing', () => {
  const res = evaluateEditorialPolicyGate({
    headline: 'বিদ্যুৎ গ্রিড আধুনিকায়ন',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/desk/power',
    visualType: 'ai_reconstructed',
    mandatoryScreenLabelBn: null,
    licenseVerified: true,
    licenseProofUrl: 'https://banglarvoice24news.com/license/ai-scene',
    taslCredit: 'Grid Scene | BVAI Studio | Banglar Voice | CC0 Original',
    exifVerified: false,
    c2paStatus: 'absent',
  });
  assert.equal(res.allowed, false);
  assert.ok(res.violations.some((v) => v.includes('Mandatory screen label required')));
});

test('blocks exact_footage when both EXIF and C2PA are absent', () => {
  const res = evaluateEditorialPolicyGate({
    headline: 'চট্টগ্রাম বন্দরে সরাসরি দৃশ্য',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/field/ctg',
    visualType: 'exact_footage',
    mandatoryScreenLabelBn: null,
    licenseVerified: true,
    licenseProofUrl: 'https://banglarvoice24news.com/field-license/ctg',
    taslCredit: 'Ctg Port Live | Reporter Hasan | Banglar Voice | Original Assignment',
    exifVerified: false,
    c2paStatus: 'absent',
  });
  assert.equal(res.allowed, false);
  assert.ok(res.violations.some((v) => v.includes('EXIF or C2PA provenance')));
});

test('allows fully compliant non-exact and exact packages when switches are clear', () => {
  const nonExact = evaluateEditorialPolicyGate({
    headline: 'সেমিকন্ডাক্টর ল্যাব উদ্বোধন',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/tech/lab',
    visualType: 'cc_pd',
    mandatoryScreenLabelBn: 'প্রতীকী ছবি',
    licenseVerified: true,
    licenseProofUrl: 'https://commons.wikimedia.org/wiki/File:Lab.jpg',
    taslCredit: 'AI Lab | Wikimedia Author | Wikimedia Commons | CC-BY-SA-4.0',
    exifVerified: false,
    c2paStatus: 'absent',
    targetSurface: 'tv',
  });
  assert.equal(nonExact.allowed, true);

  const exact = evaluateEditorialPolicyGate({
    headline: 'সচিবালয়ে জরুরি ব্রিফিং',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/field/briefing',
    visualType: 'exact_footage',
    mandatoryScreenLabelBn: null,
    licenseVerified: true,
    licenseProofUrl: 'https://banglarvoice24news.com/field-license/briefing',
    taslCredit: 'Press Briefing | Field Reporter | Banglar Voice | Original Assignment',
    exifVerified: true,
    c2paStatus: 'valid',
    targetSurface: 'tv',
  });
  assert.equal(exact.allowed, true);
});

test('emergency_broadcast_freeze kill-switch blocks TV and Studio playout', () => {
  const frozen = evaluateEditorialPolicyGate({
    headline: 'জরুরি অর্থনৈতিক বার্তা',
    claimsVerified: true,
    sourceCitation: 'https://banglarvoice24news.com/desk/econ',
    visualType: 'archive',
    mandatoryScreenLabelBn: 'আর্কাইভ ফুটেজ',
    licenseVerified: true,
    licenseProofUrl: 'https://archive.org/details/econ-2026',
    taslCredit: 'Dhaka Skyline | BVAI | Internet Archive | Public Domain',
    exifVerified: true,
    c2paStatus: 'valid',
    killSwitches: { emergency_broadcast_freeze: true },
    targetSurface: 'tv',
  });
  assert.equal(frozen.allowed, false);
  assert.ok(frozen.violations.some((v) => v.includes('Emergency Broadcast Freeze')));
});

test('5-role RBAC enforces strict separation of duties', () => {
  assert.equal(
    checkRolePermission(DEFAULT_RBAC_ROLES, 'Field Reporter', 'canToggleKillSwitch').allowed,
    false,
  );
  assert.equal(
    checkRolePermission(DEFAULT_RBAC_ROLES, 'Field Reporter', 'canSubmitField').allowed,
    true,
  );
  assert.equal(
    checkRolePermission(DEFAULT_RBAC_ROLES, 'Editor-in-Chief', 'canToggleKillSwitch').allowed,
    true,
  );
  assert.equal(
    checkRolePermission(DEFAULT_RBAC_ROLES, 'Compliance Auditor', 'canToggleKillSwitch').allowed,
    true,
  );
  assert.equal(
    checkRolePermission(DEFAULT_RBAC_ROLES, 'Broadcast Producer', 'canAirTv').allowed,
    true,
  );
});

test('clean-room IP audit catches proprietary trademark or commercial font strings', () => {
  assert.equal(auditCleanRoomIpBoundaries('বাংলার ভয়েস Source Serif 4 Noto Serif Bengali').clean, true);
  assert.equal(auditCleanRoomIpBoundaries('Licensed from The New York Times Cheltenham').clean, false);
});
