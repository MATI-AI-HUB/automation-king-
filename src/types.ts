export type Lang = 'en' | 'bn';

export type NavSection =
  | 'overview'
  | 'feedqa'
  | 'audit'
  | 'patches'
  | 'architecture'
  | 'mobile'
  | 'golive';

export interface WorkspaceTargets {
  repoOwner: string;
  repoName: string;
  vercelUrl: string;
  renderBaseUrl: string;
  feedUrl: string;
  supabaseUrl: string;
}

export interface ProbeResult {
  id: string;
  label: string;
  url: string;
  status: number | null;
  ok: boolean;
  latencyMs: number;
  state: 'healthy' | 'warning' | 'error';
  summary: string;
  headers: Record<string, string>;
  feedAudit?: {
    payloadBytes: number;
    hasCacheControl: boolean;
    hasSMaxAge: boolean;
    hasETag: boolean;
    itemCount: number | null;
    missingImageCount: number;
    missingPublishedAtCount: number;
    localhostLeakCount?: number;
    refusalCount?: number;
  };
}

export interface ProbeHistoryEntry {
  checkedAt: string;
  avgLatencyMs: number;
  healthyCount: number;
  warningCount: number;
  errorCount: number;
  totalCount: number;
  feedLatencyMs: number | null;
  renderLatencyMs: number | null;
}

export interface FeedArticleQa {
  index: number;
  id: string;
  title: string;
  summary: string;
  category: string;
  author: string;
  sourceType: string;
  articleUrl: string | null;
  imageUrl: string | null;
  imageState: 'ok' | 'missing' | 'base64' | 'broken' | 'unchecked';
  imageStatus: number | null;
  imageContentType: string | null;
  publishedAt: string | null;
  timestampState: 'ok' | 'missing' | 'invalid';
  videoStatus: string | null;
  youtubeVideoId: string | null;
  hasLocalhostLeak: boolean;
  isRefusalHeadline: boolean;
  issues: string[];
}

export interface FeedInspectResult {
  checkedAt: string;
  url: string;
  status: number | null;
  ok: boolean;
  latencyMs: number;
  payloadBytes: number;
  headers: Record<string, string>;
  cacheOk: boolean;
  hasETag: boolean;
  summary: {
    totalItems: number;
    healthyItems: number;
    missingImageCount: number;
    brokenImageCount: number;
    base64ImageCount: number;
    missingTimestampCount: number;
    shortTitleCount: number;
    checkedImageCount: number;
    localhostLeakCount: number;
    refusalCount: number;
    hasVideoMetadataCount: number;
  };
  items: FeedArticleQa[];
  error?: string;
}

export interface RepoMeta {
  fullName: string;
  htmlUrl: string;
  defaultBranch: string;
  private: boolean;
  description: string | null;
  pushedAt: string;
  updatedAt: string;
  openIssuesCount: number;
  sizeKb: number;
  stargazersCount: number;
  rateLimitRemaining: string | null;
  fetchedAt: string;
}

export interface WorkflowRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  headBranch: string;
  headSha: string;
  shortSha: string;
  event: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface AuditCommit {
  sha: string;
  shortSha: string;
  title: string;
  fullMessage: string;
  authorName: string;
  authorLogin: string | null;
  dateIso: string;
  htmlUrl: string;
  parentsCount: number;
  ciRun?: WorkflowRunSummary | null;
}

export interface CommitDetail {
  sha: string;
  stats: {
    total: number;
    additions: number;
    deletions: number;
  };
  removedCount: number;
  files: Array<{
    filename: string;
    status: string;
    additions: number;
    deletions: number;
    changes: number;
  }>;
  totalFiles: number;
}

export interface WorkflowAudit {
  workflows: Array<{
    name: string;
    path: string;
    size: number;
    htmlUrl: string;
  }>;
  keepalive: {
    name: string;
    path: string;
    content: string;
    bareRenderHits: Array<{ line: number; text: string }>;
  } | null;
  fetchedAt: string;
}

export interface TreeEntry {
  name: string;
  type: string;
  size: number;
  htmlUrl: string;
}

export interface FlutterAppConfig {
  id: string;
  flavor: string;
  label: string;
  applicationId: string;
  targetSdk: number;
  apiBaseUrl: string;
  playTrack: 'internal' | 'alpha' | 'production';
}
