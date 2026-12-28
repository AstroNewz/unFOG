import { z } from 'zod';

export const ReviewLabelSchema = z.enum(['CONFIRMED', 'UNCLEAR', 'MISSING']);
export type ReviewLabel = z.infer<typeof ReviewLabelSchema>;

export const ReviewCategorySchema = z.enum([
  'deliverables',
  'features',
  'content',
  'design',
  'timeline',
  'budget',
  'responsibilities',
  'launch',
  'constraints',
]);
export type ReviewCategory = z.infer<typeof ReviewCategorySchema>;

export const ItemSourceSchema = z.enum(['rule', 'ai', 'user', 'reply']);
export type ItemSource = z.infer<typeof ItemSourceSchema>;

export const ProjectPackSchema = z.enum(['website', 'app', 'design', 'content']);
export type ProjectPack = z.infer<typeof ProjectPackSchema>;

export const RawExtractedItemSchema = z.object({
  id: z.string().optional(),
  label: ReviewLabelSchema,
  category: ReviewCategorySchema,
  slotId: z.string().optional(),
  title: z.string().min(1).max(160),
  summary: z.string().min(1).max(400),
  quote: z.string().max(320).nullable().optional(),
  competingQuote: z.string().max(320).nullable().optional(),
  isContradiction: z.boolean().optional(),
  vagueTerm: z.string().max(80).nullable().optional(),
  blocking: z.boolean().default(false),
  source: ItemSourceSchema.default('rule'),
});
export type RawExtractedItem = z.infer<typeof RawExtractedItemSchema>;

export const ExtractionResponseSchema = z.object({
  items: z.array(RawExtractedItemSchema),
  model: z.string().optional(),
  provider: z.string().optional(),
  attempts: z.number().optional(),
});
export type ExtractionResponse = z.infer<typeof ExtractionResponseSchema>;

export interface TextSpan {
  start: number;
  end: number;
}

export interface ReceiptProvenance {
  line: number;
  endLine: number;
  messageIndex?: number;
  sender?: string | null;
  senderRole?: 'client' | 'freelancer' | 'system' | 'unknown';
  timestamp?: string | null;
  label: string;
}

export interface ChatTurn {
  messageIndex: number;
  sender: string | null;
  senderRole: 'client' | 'freelancer' | 'system' | 'unknown';
  timestamp: string | null;
  lineStart: number;
  lineEnd: number;
  bodyStart: number;
  bodyEnd: number;
  bodyText: string;
}

export interface ParsedChatThread {
  isMultiTurn: boolean;
  format: 'single' | 'whatsapp' | 'email' | 'dialogue';
  turns: ChatTurn[];
  clientTurnCount: number;
  freelancerTurnCount: number;
  /** Joined client message bodies (free of WhatsApp/email header timestamps). */
  clientCorpusText: string;
}

export interface ContradictionRecord {
  id: string;
  category: ReviewCategory;
  slotId?: string;
  topic: string;
  firstQuote: string;
  firstSpan: TextSpan;
  firstProvenance: ReceiptProvenance;
  secondQuote: string;
  secondSpan: TextSpan;
  secondProvenance: ReceiptProvenance;
  summary: string;
}

export interface VerifiedReviewItem {
  id: string;
  label: ReviewLabel;
  category: ReviewCategory;
  slotId?: string;
  title: string;
  summary: string;
  quote: string | null;
  receiptSpan: TextSpan | null;
  provenance?: ReceiptProvenance | null;
  competingQuote?: string | null;
  competingSpan?: TextSpan | null;
  competingProvenance?: ReceiptProvenance | null;
  isContradiction?: boolean;
  vagueTerm: string | null;
  blocking: boolean;
  source: ItemSource;
  verified: boolean;
  demoted: boolean;
  demotionReason?: string;
  originVersion: number;
  fromReply?: boolean;
  replyQuote?: string | null;
}

export interface PiiRedaction {
  id: string;
  type: 'email' | 'phone' | 'upi';
  placeholder: string;
  originalValue: string;
  start: number;
  end: number;
}

export interface VagueMatch {
  term: string;
  matchedText: string;
  lang: 'en' | 'hinglish' | 'hindi';
  category: ReviewCategory;
  whyFoggy: string;
  start: number;
  end: number;
}

export interface ScanResult {
  originalText: string;
  maskedText: string;
  redactions: PiiRedaction[];
  vagueMatches: VagueMatch[];
  hasHinglish: boolean;
  hinglishTokens: string[];
  hasDevanagari?: boolean;
  devanagariTokens?: string[];
  detectedDates: string[];
  detectedBudgets: string[];
  detectedPages: string[];
  detectedFeatures: string[];
  thread?: ParsedChatThread;
  contradictions?: ContradictionRecord[];
}

export interface AuditEntry {
  id: string;
  itemId: string;
  title: string;
  candidateLabel: ReviewLabel;
  finalLabel: ReviewLabel;
  quote: string | null;
  source: ItemSource;
  verified: boolean;
  demoted: boolean;
  reason: string;
  span: TextSpan | null;
  provenanceLabel?: string;
}

export interface GoHoldGate {
  status: 'GO' | 'HOLD';
  blockingCount: number;
  confirmedCount: number;
  unclearCount: number;
  missingCount: number;
  readinessScore: number;
  reason: string;
}

export interface CollapseOption {
  key: 'A' | 'B' | 'C';
  label: string;
}

export interface CollapseQuestion {
  id: string;
  number: number;
  itemId: string;
  slotId?: string;
  category: ReviewCategory;
  blocking: boolean;
  vagueTerm?: string | null;
  quote?: string | null;
  competingQuotes?: [string, string];
  isContradiction?: boolean;
  inputHint?: 'standard' | 'date' | 'budget';
  promptEn: string;
  promptHinglish: string;
  options: [CollapseOption, CollapseOption, CollapseOption];
  selected: boolean;
}

export interface BriefSection {
  id: string;
  category: ReviewCategory;
  heading: string;
  status: ReviewLabel;
  lines: {
    id: string;
    text: string;
    quote: string | null;
    competingQuote?: string | null;
    provenanceLabel?: string | null;
    label: ReviewLabel;
    source: ItemSource;
    fromReply?: boolean;
  }[];
}

export interface ChecklistItem {
  id: string;
  label: ReviewLabel;
  category: ReviewCategory;
  text: string;
  quote: string | null;
  checked: boolean;
  blocking: boolean;
}

export interface CompiledBrief {
  title: string;
  version: number;
  generatedAt: string;
  gate: GoHoldGate;
  sections: BriefSection[];
  checklist: ChecklistItem[];
}

export interface ReplyDiffEntry {
  itemId: string;
  title: string;
  category: ReviewCategory;
  previousLabel: ReviewLabel;
  newLabel: ReviewLabel;
  replyQuote: string;
  matchedQuestion?: string;
}

export interface ReplyDiff {
  fromVersion: number;
  toVersion: number;
  replyText: string;
  maskedReplyText: string;
  resolved: ReplyDiffEntry[];
  newlyConfirmed: VerifiedReviewItem[];
  stillBlockingCount: number;
  previousGate: GoHoldGate;
  newGate: GoHoldGate;
  appliedAt: string;
  viaSignedLink?: boolean;
}

export type EngineMode = 'rules-only' | 'hybrid-ai';
export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface BriefReview {
  id: string;
  title: string;
  pack: ProjectPack;
  version: number;
  createdAt: string;
  updatedAt: string;
  engineMode: EngineMode;
  providerLabel: string;
  circuitState?: CircuitBreakerState;
  piiMaskEnabled: boolean;
  hinglishMode: boolean;
  scan: ScanResult;
  items: VerifiedReviewItem[];
  auditLog: AuditEntry[];
  gate: GoHoldGate;
  brief: CompiledBrief;
  questions: CollapseQuestion[];
  replyHistory: ReplyDiff[];
  processingMs: number;
}

export const CATEGORY_META: Record<
  ReviewCategory,
  { label: string; shortLabel: string; order: number }
> = {
  deliverables: { label: 'Deliverables & Pages', shortLabel: 'Deliverables', order: 1 },
  features: { label: 'Features & Functionality', shortLabel: 'Features', order: 2 },
  content: { label: 'Content & Media Supply', shortLabel: 'Content', order: 3 },
  design: { label: 'Visual Style & Design', shortLabel: 'Design', order: 4 },
  timeline: { label: 'Timeline & Deadlines', shortLabel: 'Timeline', order: 5 },
  budget: { label: 'Budget & Revisions', shortLabel: 'Budget', order: 6 },
  responsibilities: { label: 'Responsibilities & Sign-off', shortLabel: 'Sign-off', order: 7 },
  launch: { label: 'Domain, Hosting & Launch', shortLabel: 'Launch', order: 8 },
  constraints: { label: 'Constraints & Stack', shortLabel: 'Constraints', order: 9 },
};
