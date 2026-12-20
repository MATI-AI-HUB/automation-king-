import type {
  AdminRoleName,
  KillSwitchKey,
  MandatoryScreenLabelBn,
  PolicyGateResult,
  RbacRoleRecord,
  VisualType,
} from './types.ts';

export const MANDATORY_SCREEN_LABELS: readonly MandatoryScreenLabelBn[] = [
  'আর্কাইভ ফুটেজ',
  'প্রতীকী ছবি',
  'পুনর্নির্মিত দৃশ্য',
];

export const DEFAULT_RBAC_ROLES: readonly RbacRoleRecord[] = [
  {
    roleName: 'Editor-in-Chief',
    labelBn: 'প্রধান সম্পাদক',
    canSubmitField: true,
    canVerifyForensics: true,
    canProduceStudio: true,
    canAirTv: true,
    canToggleKillSwitch: true,
    description: 'Full editorial authority, breaking override, and emergency broadcast kill-switches.',
  },
  {
    roleName: 'Fact-Checker',
    labelBn: 'তথ্য যাচাই কর্মকর্তা',
    canSubmitField: false,
    canVerifyForensics: true,
    canProduceStudio: false,
    canAirTv: false,
    canToggleKillSwitch: false,
    description: 'Verifies EXIF, C2PA, reverse-search dates, TASL license proof, and source citations.',
  },
  {
    roleName: 'Broadcast Producer',
    labelBn: 'সম্প্রচার প্রযোজক',
    canSubmitField: false,
    canVerifyForensics: false,
    canProduceStudio: true,
    canAirTv: true,
    canToggleKillSwitch: false,
    description: 'Operates 3-pane Studio control room, 149 WPM scripts, and 16:9 TV playout queue.',
  },
  {
    roleName: 'Field Reporter',
    labelBn: 'মাঠ পর্যায়ের প্রতিবেদক',
    canSubmitField: true,
    canVerifyForensics: false,
    canProduceStudio: false,
    canAirTv: false,
    canToggleKillSwitch: false,
    description: 'Submits field reports, raw camera EXIF/C2PA assets, and verified TASL attributions.',
  },
  {
    roleName: 'Compliance Auditor',
    labelBn: 'কমপ্লায়েন্স অডিটর',
    canSubmitField: false,
    canVerifyForensics: true,
    canProduceStudio: false,
    canAirTv: false,
    canToggleKillSwitch: true,
    description: 'Audits immutable compliance ledger, clean-room IP boundaries, and legal kill-switches.',
  },
];

export type RoleCapability =
  | 'canSubmitField'
  | 'canVerifyForensics'
  | 'canProduceStudio'
  | 'canAirTv'
  | 'canToggleKillSwitch';

export function checkRolePermission(
  roles: readonly RbacRoleRecord[],
  roleName: AdminRoleName,
  capability: RoleCapability,
): { allowed: boolean; reason: string } {
  const role = roles.find((r) => r.roleName === roleName);
  if (!role) {
    return { allowed: false, reason: `Unknown role "${roleName}" denied.` };
  }
  if (!role[capability]) {
    return {
      allowed: false,
      reason: `RBAC Policy Denied: Role "${roleName}" lacks "${capability}" permission.`,
    };
  }
  return { allowed: true, reason: `RBAC Approved for "${roleName}" (${capability}).` };
}

export interface EditorialPolicyInput {
  headline: string;
  claimsVerified: boolean;
  sourceCitation: string;
  visualType: VisualType;
  mandatoryScreenLabelBn: MandatoryScreenLabelBn | null;
  licenseVerified: boolean;
  licenseProofUrl: string;
  taslCredit: string;
  exifVerified: boolean;
  c2paStatus: 'valid' | 'absent';
  killSwitches?: Partial<Record<KillSwitchKey, boolean>>;
  targetSurface?: 'reporter' | 'studio' | 'tv' | 'reader';
}

export function isValidTaslCredit(tasl: string): boolean {
  const parts = tasl
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length >= 4;
}

export function evaluateEditorialPolicyGate(input: EditorialPolicyInput): PolicyGateResult {
  const violations: string[] = [];
  const checks: PolicyGateResult['checks'] = [];
  const switches = input.killSwitches ?? {};

  // 1. Kill-Switch: Emergency Broadcast Freeze
  const freezeActive = Boolean(switches.emergency_broadcast_freeze);
  const freezeBlocked =
    freezeActive && (input.targetSurface === 'tv' || input.targetSurface === 'studio');
  checks.push({
    id: 'kill_switch_freeze',
    label: 'Broadcast Freeze Kill-Switch Clear',
    passed: !freezeBlocked,
    detail: freezeBlocked
      ? 'BLOCKED: Emergency Broadcast Freeze is ACTIVE in Admin Governance.'
      : freezeActive
        ? 'Freeze active on TV/Studio playout'
        : 'Broadcast pipeline clear',
  });
  if (freezeBlocked) {
    violations.push('Emergency Broadcast Freeze kill-switch is active; airing and publishing are halted.');
  }

  // 2. Zero Unverified Claims
  const hasSource = Boolean(input.sourceCitation.trim()) && input.sourceCitation.trim().length >= 5;
  const claimsOk = input.claimsVerified && hasSource;
  checks.push({
    id: 'verified_claims',
    label: 'Zero Unverified Claims + Primary Source',
    passed: claimsOk,
    detail: claimsOk
      ? 'Verified factual claim with primary attribution'
      : 'Claims unverified or primary source attribution missing',
  });
  if (!claimsOk) {
    violations.push('Unverified claim blocked: primary source verification is mandatory.');
  }

  // 3. Zero Copyright Risk: Verified License + Proof
  const licenseOk =
    input.licenseVerified &&
    Boolean(input.licenseProofUrl.trim()) &&
    (input.licenseProofUrl.trim().startsWith('https://') ||
      input.licenseProofUrl.trim().startsWith('self-hosted://'));
  checks.push({
    id: 'license_verified',
    label: 'Verified Media License & Proof URL',
    passed: licenseOk,
    detail: licenseOk
      ? `Verified (${input.licenseProofUrl.trim().slice(0, 48)})`
      : 'Missing verified media license or HTTPS license proof URL',
  });
  if (!licenseOk) {
    violations.push('Unlicensed visual blocked: verified license and proof URL are required.');
  }

  // 4. Mandatory TASL Credit (Title | Author | Source | License)
  const taslOk = isValidTaslCredit(input.taslCredit);
  checks.push({
    id: 'tasl_credit',
    label: '4-Part TASL Attribution (Title | Author | Source | License)',
    passed: taslOk,
    detail: taslOk
      ? input.taslCredit.trim()
      : 'TASL credit must follow "Title | Author | Source | License"',
  });
  if (!taslOk) {
    violations.push('Incomplete TASL credit: must provide Title | Author | Source | License.');
  }

  // 5. Mandatory Screen Label for Non-Exact Footage
  const isExact = input.visualType === 'exact_footage';
  const validLabel =
    input.mandatoryScreenLabelBn !== null &&
    MANDATORY_SCREEN_LABELS.includes(input.mandatoryScreenLabelBn);
  const labelOk = isExact ? input.mandatoryScreenLabelBn === null : validLabel;
  checks.push({
    id: 'mandatory_screen_label',
    label: 'Mandatory Bangla Screen Label Policy',
    passed: labelOk,
    detail: isExact
      ? input.mandatoryScreenLabelBn === null
        ? 'Exact footage (screen label omitted)'
        : 'Exact footage should not carry symbolic screen label'
      : validLabel
        ? `Locked label: ${input.mandatoryScreenLabelBn}`
        : 'Non-exact visual missing আর্কাইভ ফুটেজ / প্রতীকী ছবি / পুনর্নির্মিত দৃশ্য label',
  });
  if (!labelOk) {
    violations.push(
      isExact
        ? 'Exact footage must not specify a non-exact screen label.'
        : 'Mandatory screen label required for non-exact visual (আর্কাইভ ফুটেজ / প্রতীকী ছবি / পুনর্নির্মিত দৃশ্য).',
    );
  }

  // 6. Forensics Requirement for Exact Footage or Unverified Asset Block Kill-Switch
  const exactForensicsOk = !isExact || input.exifVerified || input.c2paStatus === 'valid';
  const unverifiedBlockActive = Boolean(switches.block_unverified_assets);
  const unverifiedBlocked =
    unverifiedBlockActive && !input.exifVerified && input.c2paStatus !== 'valid' && input.visualType !== 'graphics_card';
  const forensicsOk = exactForensicsOk && !unverifiedBlocked;
  checks.push({
    id: 'forensics_exif_c2pa',
    label: 'EXIF / C2PA Forensic Provenance',
    passed: forensicsOk,
    detail: unverifiedBlocked
      ? 'BLOCKED by Admin "Block Unverified Assets" kill-switch (no EXIF/C2PA)'
      : exactForensicsOk
        ? `EXIF=${input.exifVerified} · C2PA=${input.c2paStatus}`
        : 'Exact footage requires embedded EXIF or valid C2PA provenance',
  });
  if (!forensicsOk) {
    violations.push(
      unverifiedBlocked
        ? 'Admin "Block Unverified Assets" kill-switch blocked asset lacking EXIF/C2PA.'
        : 'Exact footage claim blocked: EXIF or C2PA provenance verification required.',
    );
  }

  return {
    allowed: violations.length === 0,
    violations,
    checks,
  };
}

const PROPRIETARY_IP_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /\bnew\s+york\s+times\b/i, label: 'The New York Times trademark' },
  { pattern: /\bnytimes\b/i, label: 'NYTimes trademark' },
  { pattern: /cheltenham|karnak|imperial\s+bt/i, label: 'Proprietary commercial font reference' },
];

export function auditCleanRoomIpBoundaries(text: string): {
  clean: boolean;
  findings: string[];
} {
  const findings: string[] = [];
  for (const rule of PROPRIETARY_IP_PATTERNS) {
    if (rule.pattern.test(text)) {
      findings.push(rule.label);
    }
  }
  return { clean: findings.length === 0, findings };
}
