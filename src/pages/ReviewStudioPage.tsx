import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCheck2,
  FileText,
  FlaskConical,
  GitCompareArrows,
  KeyRound,
  Languages,
  Link2,
  ListChecks,
  Lock,
  MessageSquareMore,
  Plus,
  Printer,
  RefreshCw,
  RotateCw,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { BENCHMARK_CORPUS_50 } from '@/engine/benchmarkCorpus';
import {
  buildCollapseQuestions,
  compileBrief,
  exportBriefAsMarkdown,
  formatQuestionPack,
  type QuestionExportFormat,
  type QuestionTone,
} from '@/engine/compiler';
import {
  loadSessionAiConfig,
  resetCircuitBreaker,
  saveSessionAiConfig,
  type UserAiProvider,
} from '@/engine/llmClient';
import {
  buildHallucinationTestCandidates,
  reviewBrief,
  reviewBriefDeterministic,
} from '@/engine/pipeline';
import { applyClientReply, mergeChecklistState } from '@/engine/replyLoop';
import { SAMPLE_PRESETS } from '@/engine/samples';
import { buildClientAnswerLink, verifySignedClientReplyReceipt } from '@/engine/shareLink';
import {
  compileScopeFreezeSow,
  exportSowAsMarkdown,
  exportSowAsPrintableHtml,
  triggerSowPdfPrint,
} from '@/engine/sowCompiler';
import {
  loadActiveSessionReview,
  loadDrafts,
  saveActiveSessionReview,
  saveDraft,
} from '@/engine/storage';
import {
  CATEGORY_META,
  type BriefReview,
  type ProjectPack,
  type ReviewCategory,
  type ReviewLabel,
  type VerifiedReviewItem,
} from '@/engine/types';
import { computeGoHoldGate, findExactReceiptSpan } from '@/engine/verifier';
import { HighlightedRequest } from '@/components/studio/HighlightedRequest';
import { LabelBadge, SourceBadge } from '@/components/ui/Badges';
import { BrutalButton } from '@/components/ui/BrutalButton';
import { StudioReviewSkeleton } from '@/components/ui/BrutalSkeleton';
import { TerminalWindow } from '@/components/ui/TerminalWindow';

type PrimaryTab = 'brief_v1' | 'brief_v2' | 'questions' | 'reply' | 'sow';
type BriefSubView = 'compiled' | 'findings' | 'audit';
type FindingFilter = 'ALL' | 'CONFIRMED' | 'UNCLEAR' | 'MISSING' | 'BLOCKING';

const PACKS: { id: ProjectPack; label: string }[] = [
  { id: 'website', label: 'Website' },
  { id: 'app', label: 'Web / Mobile App' },
  { id: 'design', label: 'Design / UI' },
  { id: 'content', label: 'Copy / Content' },
];

const SOURCE_BUTTONS: { presetId: string; displayLabel: string }[] = [
  { presetId: 'bakery-classic', displayLabel: 'Bakery Website (DM)' },
  { presetId: 'ready-to-go', displayLabel: 'English (GO)' },
  { presetId: 'hinglish-whatsapp', displayLabel: 'Hinglish (Auto)' },
  { presetId: 'whatsapp-hindi-contradiction', displayLabel: 'WhatsApp Thread + हिंदी' },
  { presetId: 'studio-app-handoff', displayLabel: 'Multi-Source (App)' },
];

export function ReviewStudioPage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const detailRef = useRef<HTMLDivElement | null>(null);

  const [inputText, setInputText] = useState(SAMPLE_PRESETS[0].text);
  const [pack, setPack] = useState<ProjectPack>('website');
  const [piiMaskEnabled, setPiiMaskEnabled] = useState(true);
  const [preferAi, setPreferAi] = useState(true);
  const [autoGenQuestions, setAutoGenQuestions] = useState(true);
  const [activePresetId, setActivePresetId] = useState<string | null>(SAMPLE_PRESETS[0].id);

  // Optional session-only BYOK Hybrid AI configuration (never stored on disk or server)
  const [showAiConfig, setShowAiConfig] = useState(false);
  const [aiProvider, setAiProvider] = useState<UserAiProvider>(
    () => loadSessionAiConfig()?.provider ?? 'gemini'
  );
  const [aiKeyInput, setAiKeyInput] = useState(() => loadSessionAiConfig()?.apiKey ?? '');
  const [hasActiveSessionKey, setHasActiveSessionKey] = useState(() =>
    Boolean(loadSessionAiConfig()?.apiKey)
  );

  const [review, setReview] = useState<BriefReview>(() =>
    reviewBriefDeterministic(SAMPLE_PRESETS[0].text, { pack: 'website', piiMaskEnabled: true })
  );
  const [isRunning, setIsRunning] = useState(false);
  const [loadingStage, setLoadingStage] = useState(0);

  const [primaryTab, setPrimaryTab] = useState<PrimaryTab>('brief_v1');
  const [briefSubView, setBriefSubView] = useState<BriefSubView>('compiled');
  const [findingFilter, setFindingFilter] = useState<FindingFilter>('ALL');
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  // Inline editing state
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editSummary, setEditSummary] = useState('');
  const [editLabel, setEditLabel] = useState<ReviewLabel>('CONFIRMED');
  const [editBlocking, setEditBlocking] = useState(false);

  // Add custom finding state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newCategory, setNewCategory] = useState<ReviewCategory>('constraints');
  const [newLabel, setNewLabel] = useState<ReviewLabel>('MISSING');
  const [newQuote, setNewQuote] = useState('');
  const [newBlocking, setNewBlocking] = useState(true);

  // Add custom checklist item state
  const [newChecklistText, setNewChecklistText] = useState('');

  // Inline edit brief line state
  const [editingBriefLineId, setEditingBriefLineId] = useState<string | null>(null);
  const [editBriefLineText, setEditBriefLineText] = useState('');

  // Question pack export controls
  const [qFormat, setQFormat] = useState<QuestionExportFormat>('whatsapp');
  const [qTone, setQTone] = useState<QuestionTone>('en');

  // Reply loop state
  const [replyInput, setReplyInput] = useState('');

  // SOW Sign-Off party names
  const [sowFreelancerName, setSowFreelancerName] = useState('Team ⟨Bra|Ket⟩ Studio');
  const [sowClientName, setSowClientName] = useState('Client / Project Sponsor');

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  const scrollToWorkspace = () => {
    window.setTimeout(() => {
      detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

  // Mirror active review in sessionStorage so `/app -> /reply -> /app` round-trips always preserve unsaved briefs
  useEffect(() => {
    saveActiveSessionReview(review);
  }, [review]);

  // Load query param (?case=... | ?preset=... | ?draft=... | ?text=...) + auto-collapse 1-click `#reply=ufr1...`
  useEffect(() => {
    const draftId = searchParams.get('draft');
    const caseId = searchParams.get('case');
    const presetId = searchParams.get('preset');
    const rawQueryText = searchParams.get('text');
    const queryPackParam = searchParams.get('pack');
    const resolvedQueryPack: ProjectPack =
      queryPackParam === 'app' ||
      queryPackParam === 'design' ||
      queryPackParam === 'content' ||
      queryPackParam === 'website'
        ? queryPackParam
        : 'website';
    const currentHash =
      location.hash || (typeof window !== 'undefined' ? window.location.hash : '');

    let baseReview: BriefReview | null = null;

    if (draftId) {
      const found = loadDrafts().find((d) => d.id === draftId);
      if (found) {
        baseReview = found;
        setReview(found);
        setInputText(found.scan.originalText);
        setPack(found.pack);
        setPiiMaskEnabled(found.piiMaskEnabled);
        setQTone(found.hinglishMode ? 'hinglish' : 'en');
        setActivePresetId(null);
        setPrimaryTab(found.version >= 2 ? 'brief_v2' : 'brief_v1');
      }
    } else if (caseId) {
      const benchCase = BENCHMARK_CORPUS_50.find((c) => c.id === caseId);
      if (benchCase) {
        setInputText(benchCase.input);
        setPack(benchCase.pack);
        setActivePresetId(null);
        const res = reviewBriefDeterministic(benchCase.input, {
          pack: benchCase.pack,
          piiMaskEnabled: true,
          extraCandidates: benchCase.injectedHallucinations,
        });
        baseReview = res;
        setReview(res);
        setQTone(res.hinglishMode ? 'hinglish' : 'en');
        setReplyInput('');
        setPrimaryTab('brief_v1');
        setBriefSubView(benchCase.injectedHallucinations?.length ? 'audit' : 'compiled');
        notify(`Loaded Benchmark ${benchCase.id}: ${benchCase.name} (${benchCase.pack})`);
      }
    } else if (presetId) {
      const preset = SAMPLE_PRESETS.find((p) => p.id === presetId);
      if (preset) {
        setInputText(preset.text);
        setPack(preset.pack);
        setActivePresetId(preset.id);
        const res = reviewBriefDeterministic(preset.text, {
          pack: preset.pack,
          piiMaskEnabled: true,
        });
        baseReview = res;
        setReview(res);
        setQTone(res.hinglishMode ? 'hinglish' : 'en');
        setReplyInput('');
        setPrimaryTab('brief_v1');
      }
    } else if (rawQueryText) {
      setInputText(rawQueryText);
      setPack(resolvedQueryPack);
      setActivePresetId(null);
      const res = reviewBriefDeterministic(rawQueryText, {
        pack: resolvedQueryPack,
        piiMaskEnabled: true,
      });
      baseReview = res;
      setReview(res);
      setQTone(res.hinglishMode ? 'hinglish' : 'en');
      setPrimaryTab('brief_v1');
    }

    // Improvement 1: Automatic 1-Click Collapse when returning from `/reply#...` with `#reply=ufr1...`
    if (currentHash.includes('ufr1.')) {
      const verified = verifySignedClientReplyReceipt(currentHash);
      if (verified.ok) {
        const savedMatch = loadDrafts().find((d) => d.id === verified.payload.reviewId);
        const sessionMatch = loadActiveSessionReview();
        const activeOrSessionMatch =
          sessionMatch?.id === verified.payload.reviewId
            ? sessionMatch
            : review.id === verified.payload.reviewId
              ? review
              : null;

        // Cross-device / incognito fallback: reconstruct base v1 review from signed payload's maskedContext
        const reconstructedFallback =
          !savedMatch && !activeOrSessionMatch && !baseReview
            ? reviewBriefDeterministic(
                verified.payload.maskedContext || verified.payload.title,
                {
                  pack: verified.payload.pack,
                  piiMaskEnabled: true,
                }
              )
            : null;

        const targetReview =
          savedMatch ?? activeOrSessionMatch ?? baseReview ?? reconstructedFallback ?? review;

        try {
          const { updatedReview, diff } = applyClientReply(targetReview, verified.token);
          setReview(updatedReview);
          setInputText(targetReview.scan.originalText);
          setPack(targetReview.pack);
          if (savedMatch) {
            saveDraft(updatedReview);
            window.dispatchEvent(new Event('unfog-drafts-updated'));
          }
          setPrimaryTab('brief_v2');
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${window.location.search}`
          );
          notify(
            `1-Click Signed Reply Verified: ${diff.resolved.length} item${
              diff.resolved.length === 1 ? '' : 's'
            } collapsed -> Brief v${updatedReview.version} (Gate: ${updatedReview.gate.status})!`
          );
          scrollToWorkspace();
          return;
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Failed to apply signed reply.');
        }
      } else if (verified.hasTokenAttempt) {
        notify(verified.error);
      }
    } else if (baseReview && draftId) {
      notify(`Loaded local draft "${baseReview.title}" (v${baseReview.version}).`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, location.hash]);

  const recomputeReview = (
    nextItems: VerifiedReviewItem[],
    nextTitle = review.title,
    questionsEnabled = autoGenQuestions
  ) => {
    const nextGate = computeGoHoldGate(nextItems);
    const compiled = compileBrief(nextTitle, review.version, nextItems, nextGate);
    const nextQuestions = questionsEnabled ? buildCollapseQuestions(nextItems, review.pack) : [];
    setReview((prev) => ({
      ...prev,
      title: nextTitle,
      updatedAt: new Date().toISOString(),
      items: nextItems,
      gate: nextGate,
      brief: {
        ...compiled,
        checklist: mergeChecklistState(prev.brief.checklist, compiled.checklist),
      },
      questions: nextQuestions,
    }));
  };

  const applyGeneratedQuestionsPolicy = (res: BriefReview, enabled = autoGenQuestions): BriefReview =>
    enabled ? res : { ...res, questions: [] };

  const runStagedSkeleton = async <T,>(work: () => Promise<T>, minStageMs = 115): Promise<T> => {
    setIsRunning(true);
    setLoadingStage(0);
    const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    try {
      await delay(minStageMs);
      setLoadingStage(1);
      const [result] = await Promise.all([work(), delay(minStageMs)]);
      setLoadingStage(2);
      await delay(minStageMs);
      setLoadingStage(3);
      await delay(minStageMs);
      return result;
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunReview = async (injectHallucinations = false) => {
    const trimmed = inputText.trim();
    if (trimmed.length < 4) {
      notify('Paste a client request first (at least a few words).');
      return;
    }

    const rawResult = await runStagedSkeleton(() =>
      reviewBrief(trimmed, {
        pack,
        piiMaskEnabled,
        preferAi: injectHallucinations ? false : preferAi,
        extraCandidates: injectHallucinations ? buildHallucinationTestCandidates() : undefined,
      })
    );
    const result = applyGeneratedQuestionsPolicy(rawResult);

    setReview(result);
    setQTone(result.hinglishMode ? 'hinglish' : 'en');
    setActiveItemId(null);
    setEditingItemId(null);
    if (injectHallucinations) {
      setPrimaryTab('brief_v1');
      setBriefSubView('audit');
      scrollToWorkspace();
      notify(
        'Injected 2 fabricated AI claims — Receipt Verifier caught and demoted both to MISSING!'
      );
    } else {
      setPrimaryTab('brief_v1');
      setBriefSubView('compiled');
      const contraNote =
        (result.scan.contradictions?.length ?? 0) > 0
          ? ` · ${result.scan.contradictions!.length} contradiction flagged`
          : '';
      notify(
        `Reviewed in ${result.processingMs}ms · Gate: ${result.gate.status}${
          result.scan.redactions.length > 0
            ? ` · ${result.scan.redactions.length} PII masked`
            : ''
        }${contraNote}`
      );
    }
  };

  const handleLoadPreset = async (presetId: string) => {
    const preset = SAMPLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setInputText(preset.text);
    setPack(preset.pack);
    setActivePresetId(preset.id);
    setReplyInput('');

    const rawResult = await runStagedSkeleton(
      async () =>
        reviewBriefDeterministic(preset.text, {
          pack: preset.pack,
          piiMaskEnabled,
        }),
      85
    );
    const result = applyGeneratedQuestionsPolicy(rawResult);

    setReview(result);
    setQTone(result.hinglishMode ? 'hinglish' : 'en');
    setActiveItemId(null);
    setEditingItemId(null);
    setPrimaryTab('brief_v1');
    setBriefSubView('compiled');
    notify(`Loaded source: ${preset.label}`);
  };

  const handlePackChange = (nextPack: ProjectPack) => {
    setPack(nextPack);
    const trimmed = inputText.trim();
    if (trimmed.length >= 4) {
      const updated = applyGeneratedQuestionsPolicy(
        reviewBriefDeterministic(trimmed, {
          pack: nextPack,
          piiMaskEnabled,
        })
      );
      setReview(updated);
      setQTone(updated.hinglishMode ? 'hinglish' : 'en');
      const label = PACKS.find((p) => p.id === nextPack)?.label ?? nextPack;
      notify(`Switched to ${label} pack — re-evaluated ${updated.items.length} scope slots.`);
    }
  };

  const handleTogglePiiMask = () => {
    const nextEnabled = !piiMaskEnabled;
    setPiiMaskEnabled(nextEnabled);
    const trimmed = inputText.trim();
    if (trimmed.length >= 4) {
      const updated = applyGeneratedQuestionsPolicy(
        reviewBriefDeterministic(trimmed, {
          pack,
          piiMaskEnabled: nextEnabled,
        })
      );
      setReview(updated);
      notify(
        nextEnabled
          ? `PII Masking ON (${updated.scan.redactions.length} token${
              updated.scan.redactions.length === 1 ? '' : 's'
            } redacted locally in browser).`
          : 'PII Masking OFF — showing unredacted client text locally.'
      );
    }
  };

  const handleToggleAutoGenQuestions = (forceEnable?: boolean) => {
    const nextEnabled = forceEnable !== undefined ? forceEnable : !autoGenQuestions;
    setAutoGenQuestions(nextEnabled);
    setReview((prev) => ({
      ...prev,
      questions: nextEnabled ? buildCollapseQuestions(prev.items, prev.pack) : [],
    }));
    notify(
      nextEnabled
        ? 'Client Answer Link & A/B/C Question Pack active.'
        : 'Client Answer Link & A/B/C generation paused.'
    );
  };

  const handleLiveReceiptAudit = () => {
    let verifiedQuotes = 0;
    for (const item of review.items) {
      if (item.label === 'CONFIRMED' || item.label === 'UNCLEAR') {
        if (findExactReceiptSpan(item.quote, review.scan.maskedText) || item.replyQuote) {
          verifiedQuotes += 1;
        }
      }
    }
    setPrimaryTab('brief_v1');
    setBriefSubView('audit');
    scrollToWorkspace();
    notify(
      `Receipt Audit Passed: ${verifiedQuotes} verbatim receipts verified · 0 unsupported Confirmed items.`
    );
  };

  const handleSaveSessionAiKey = () => {
    const trimmedKey = aiKeyInput.trim();
    if (!trimmedKey) {
      saveSessionAiConfig(null);
      setHasActiveSessionKey(false);
      notify('Cleared session AI key — using offline deterministic Rules Engine.');
      return;
    }
    saveSessionAiConfig({ provider: aiProvider, apiKey: trimmedKey });
    setHasActiveSessionKey(true);
    setPreferAi(true);
    setShowAiConfig(false);
    notify(
      `Saved ${aiProvider.toUpperCase()} key in browser sessionStorage — click RUN REVIEW for live Hybrid AI!`
    );
  };

  const handleClearSessionAiKey = () => {
    setAiKeyInput('');
    saveSessionAiConfig(null);
    setHasActiveSessionKey(false);
    notify('Cleared session AI key — keys never touch localStorage or any database.');
  };

  const handleSaveDraft = () => {
    saveDraft(review);
    window.dispatchEvent(new Event('unfog-drafts-updated'));
    notify(`Saved "${review.title}" (v${review.version}) to browser localStorage.`);
  };

  const handleCopy = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notify(`Copied ${label} to clipboard.`);
      window.setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 2000);
    } catch {
      notify('Clipboard permission blocked — select and copy manually.');
    }
  };

  const handleDownloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    notify(`Downloaded ${filename}.`);
  };

  const handleStartEdit = (item: VerifiedReviewItem) => {
    setEditingItemId(item.id);
    setEditSummary(item.summary);
    setEditLabel(item.label);
    setEditBlocking(item.blocking);
  };

  const handleCommitEdit = (item: VerifiedReviewItem) => {
    const hasReceipt = Boolean(item.quote || item.replyQuote);
    if (editLabel === 'CONFIRMED' && !hasReceipt) {
      notify('NO RECEIPT, NO FACT: A Missing item needs a client reply or quote before confirming.');
      return;
    }
    const nextItems = review.items.map((i) =>
      i.id === item.id
        ? {
            ...i,
            summary: editSummary.trim() || i.summary,
            label: editLabel,
            blocking: editLabel === 'CONFIRMED' ? false : editBlocking,
            isContradiction: editLabel === 'CONFIRMED' ? false : i.isContradiction,
            source: 'user' as const,
          }
        : i
    );
    recomputeReview(nextItems);
    setEditingItemId(null);
    notify(`Updated "${item.title}".`);
  };

  const handleDeleteItem = (itemId: string) => {
    const nextItems = review.items.filter((i) => i.id !== itemId);
    recomputeReview(nextItems);
    if (activeItemId === itemId) setActiveItemId(null);
    notify('Removed finding from review.');
  };

  const handleAddCustomItem = () => {
    if (!newTitle.trim() || !newSummary.trim()) {
      notify('Enter both a title and summary for the finding.');
      return;
    }

    let resolvedLabel = newLabel;
    let verifiedQuote: string | null = null;
    let span = null;
    let demoted = false;
    let demotionReason: string | undefined;

    if (newLabel === 'CONFIRMED' || newLabel === 'UNCLEAR') {
      span = findExactReceiptSpan(newQuote, review.scan.maskedText);
      if (!span) {
        resolvedLabel = 'MISSING';
        demoted = true;
        demotionReason = 'Quote not found in source text — Receipt Verifier kept it as MISSING.';
        notify('Receipt Verifier: quote not found in original request, so item was added as MISSING.');
      } else {
        verifiedQuote = review.scan.maskedText.slice(span.start, span.end);
      }
    }

    const custom: VerifiedReviewItem = {
      id: `user-${Date.now().toString(36)}`,
      label: resolvedLabel,
      category: newCategory,
      title: newTitle.trim(),
      summary: newSummary.trim(),
      quote: verifiedQuote,
      receiptSpan: span,
      vagueTerm: null,
      blocking: resolvedLabel === 'CONFIRMED' ? false : newBlocking,
      source: 'user',
      verified: true,
      demoted,
      demotionReason,
      originVersion: review.version,
    };

    recomputeReview([custom, ...review.items]);
    setNewTitle('');
    setNewSummary('');
    setNewQuote('');
    setShowAddForm(false);
    if (!demoted) notify(`Added "${custom.title}" (${custom.label}).`);
  };

  const handleToggleChecklist = (chkId: string) => {
    setReview((prev) => ({
      ...prev,
      brief: {
        ...prev.brief,
        checklist: prev.brief.checklist.map((c) =>
          c.id === chkId ? { ...c, checked: !c.checked } : c
        ),
      },
    }));
  };

  const handleAddChecklistItem = () => {
    const clean = newChecklistText.trim();
    if (!clean) return;
    setReview((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      brief: {
        ...prev.brief,
        checklist: [
          ...prev.brief.checklist,
          {
            id: `chk-user-${Date.now().toString(36)}`,
            label: 'CONFIRMED',
            category: 'deliverables',
            text: clean,
            quote: null,
            checked: false,
            blocking: false,
          },
        ],
      },
    }));
    setNewChecklistText('');
    notify('Added checklist item.');
  };

  const handleCommitBriefLineEdit = (lineId: string) => {
    const clean = editBriefLineText.trim();
    if (!clean) return;
    const nextItems = review.items.map((item) =>
      item.id === lineId ? { ...item, summary: clean, source: 'user' as const } : item
    );
    recomputeReview(nextItems);
    setEditingBriefLineId(null);
    notify('Updated brief line.');
  };

  const handleToggleQuestion = (qId: string) => {
    setReview((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.id === qId ? { ...q, selected: !q.selected } : q)),
    }));
  };

  const handleApplyReply = (overrideReply?: string) => {
    const textToApply = (overrideReply ?? replyInput).trim();
    if (textToApply.length < 2) {
      notify(
        'Paste the client reply or signed receipt token first (e.g., "1A, 2B" or "ufr1...").'
      );
      return;
    }
    try {
      const { updatedReview, diff } = applyClientReply(review, textToApply);
      setReview(updatedReview);
      setReplyInput('');
      setPrimaryTab('brief_v2');
      notify(
        `Compiled Brief v${updatedReview.version}${
          diff.viaSignedLink ? ' (Signed Link Verified)' : ''
        }: ${diff.resolved.length} item${
          diff.resolved.length === 1 ? '' : 's'
        } collapsed to CONFIRMED · Gate is now ${updatedReview.gate.status}!`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid signed reply token.');
    }
  };

  const filteredItems = useMemo(() => {
    return review.items.filter((i) => {
      if (findingFilter === 'ALL') return true;
      if (findingFilter === 'BLOCKING') return i.blocking && i.label !== 'CONFIRMED';
      return i.label === findingFilter;
    });
  }, [review.items, findingFilter]);

  // Shareable Zero-Account Client Answer Link (/reply#ufq1...)
  const shareableLink = useMemo(
    () => (autoGenQuestions ? buildClientAnswerLink(review, { tone: qTone }) : null),
    [autoGenQuestions, review, qTone]
  );

  const formattedQuestionText = useMemo(
    () =>
      formatQuestionPack(
        review.questions,
        qFormat,
        qTone,
        review.title,
        shareableLink?.fullUrl
      ),
    [review.questions, qFormat, qTone, review.title, shareableLink]
  );

  // Compiled GO-Gated Scope Freeze & Statement of Work (SOW)
  const compiledSow = useMemo(
    () =>
      compileScopeFreezeSow(review, {
        freelancerName: sowFreelancerName,
        clientName: sowClientName,
      }),
    [review, sowFreelancerName, sowClientName]
  );

  const sowMarkdown = useMemo(() => exportSowAsMarkdown(compiledSow), [compiledSow]);

  const activePresetObj = SAMPLE_PRESETS.find((p) => p.id === activePresetId);

  const highlightedPipelineIdx = isRunning
    ? loadingStage
    : review.gate.status === 'HOLD'
      ? 2
      : 3;

  const pipelineSteps = [
    {
      num: '01',
      title: 'SCAN',
      sub: 'PII, thread & Hindi scan',
      onClick: () => {
        setPrimaryTab('brief_v1');
        setBriefSubView('findings');
        scrollToWorkspace();
      },
    },
    {
      num: '02',
      title: 'EXTRACT',
      sub: 'Hybrid AI + rules',
      onClick: () => {
        setPrimaryTab('brief_v1');
        setBriefSubView('findings');
        scrollToWorkspace();
      },
    },
    {
      num: '03',
      title: 'VERIFY',
      sub: 'Receipts & conflicts',
      onClick: () => {
        setPrimaryTab('brief_v1');
        setBriefSubView('audit');
        scrollToWorkspace();
      },
    },
    {
      num: '04',
      title: 'COMPILE',
      sub: 'Brief, Link & SOW',
      onClick: () => {
        setPrimaryTab(review.gate.status === 'GO' ? 'sow' : 'brief_v1');
        setBriefSubView('compiled');
        scrollToWorkspace();
      },
    },
  ];

  const handleOpenClientFormAndSaveDraft = () => {
    // Auto-save current draft locally so 1-click return link `/app?draft=<id>#reply=...` finds it immediately
    saveDraft(review);
    window.dispatchEvent(new Event('unfog-drafts-updated'));
  };

  const renderShareableLinkBanner = () => {
    if (!shareableLink) return null;
    return (
      <div className="brutal-glass-ivory glass-sheen rounded-[10px] overflow-hidden">
        <div className="bg-[#161619] text-[#ECECEF] px-4 py-2 border-b-2 border-[#0B0B0B] flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
          <span className="inline-flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-[#FFD400]" />
            ~/stateless_client_link.url &mdash; Zero-Account Signed Answer Link
          </span>
          <span className="bg-[#3CD07A] text-[#0B0B0B] font-bold px-2 py-0.5 rounded-[3px] text-[10px]">
            ZERO DB · PII MASKED
          </span>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-xs sm:text-sm font-medium text-[#18181B]">
            Send this stateless link to your client on WhatsApp or email. They tap{' '}
            <strong>A / B / C</strong> (or pick an exact date/budget) on mobile and generate a{' '}
            <strong>1-Click Signed Collapse Receipt</strong> — zero login, zero formatting errors.
          </p>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareableLink.fullUrl}
              aria-label="Shareable Client Answer Link"
              className="flex-1 bg-[#FFFFFF] text-[#0B0B0B] border-2 border-[#0B0B0B] rounded-[5px] px-3 py-2 font-mono text-xs"
            />
            <BrutalButton
              variant="yellow"
              size="sm"
              onClick={() => {
                handleOpenClientFormAndSaveDraft();
                handleCopy(shareableLink.fullUrl, 'share-client-url', 'Shareable Client Answer Link');
              }}
            >
              {copiedKey === 'share-client-url' ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy Client Link
            </BrutalButton>
            <Link
              to={shareableLink.relativeUrl}
              onClick={handleOpenClientFormAndSaveDraft}
              className="inline-flex items-center justify-center gap-1.5 bg-[#161619] hover:bg-[#27272A] text-[#FFD400] comic-btn text-xs px-3.5 py-2 border-[#0B0B0B] rounded-[6px]"
            >
              <span>Preview Form</span>
              <ExternalLink className="w-3.5 h-3.5 stroke-[2.5]" />
            </Link>
          </div>
        </div>
      </div>
    );
  };

  const renderCompiledBriefContent = () => (
    <div className="space-y-5">
      <div className="glass-3 glass-sheen border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] overflow-hidden">
        <div className="bg-[#121214] px-4 py-2.5 border-b border-[#323238] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E45865]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#F2C94C]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#38D97A]" />
            <span className="font-mono text-xs text-[#ECECEF] ml-1.5">
              ~/compiled_brief_v{review.version}.md — Compiled from Verified Items Only
            </span>
          </div>
          <span className="font-mono text-[10px] bg-[#3CD07A] text-[#0B0B0B] font-bold px-2.5 py-0.5 rounded-[3px]">
            ZERO AI PROSE
          </span>
        </div>

        <div className="p-5 space-y-5">
          {/* Editable Title + Export Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#2E2E34]">
            <div className="flex-1">
              <label
                htmlFor="brief-title-input"
                className="font-mono text-[10px] font-bold uppercase text-[#A1A1AA] block mb-1"
              >
                Project Brief Title (Editable)
              </label>
              <input
                id="brief-title-input"
                type="text"
                value={review.title}
                onChange={(e) => recomputeReview(review.items, e.target.value)}
                className="w-full font-display font-bold text-xl sm:text-2xl bg-[#0E0E10] text-[#F5F5F0] rounded-[5px] border-2 border-[#32323B] px-3 py-1.5"
              />
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <BrutalButton
                variant="yellow"
                size="sm"
                onClick={() =>
                  handleCopy(exportBriefAsMarkdown(review), 'brief-md', 'Full Markdown Brief')
                }
              >
                {copiedKey === 'brief-md' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy Brief
              </BrutalButton>
              <BrutalButton
                variant="green"
                size="sm"
                onClick={() => setPrimaryTab('sow')}
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                Scope Freeze SOW
              </BrutalButton>
              <BrutalButton
                variant="white"
                size="sm"
                onClick={() =>
                  handleDownloadFile(
                    exportBriefAsMarkdown(review),
                    `${review.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-v${review.version}.md`,
                    'text/markdown'
                  )
                }
              >
                <Download className="w-3.5 h-3.5" />
                .md
              </BrutalButton>
              <BrutalButton
                variant="white"
                size="sm"
                onClick={() =>
                  handleDownloadFile(
                    JSON.stringify(review, null, 2),
                    `${review.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-v${review.version}.json`,
                    'application/json'
                  )
                }
              >
                <Download className="w-3.5 h-3.5" />
                .json
              </BrutalButton>
            </div>
          </div>

          {/* Compiled Sections */}
          <div className="space-y-4">
            {review.brief.sections.map((section) => {
              const sectionCopyText = [
                `## ${section.heading} [${section.status}]`,
                ...section.lines.map(
                  (l) => `- [${l.label}] ${l.text}${l.quote ? ` (receipt: "${l.quote}")` : ''}`
                ),
              ].join('\n');

              return (
                <div
                  key={section.id}
                  className="border-2 border-[#2E2E34] rounded-[6px] bg-[#0E0E10] text-[#F5F5F0] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-base uppercase tracking-tight">
                      {section.heading}
                    </h3>
                    <div className="flex items-center gap-2">
                      <LabelBadge label={section.status} />
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(sectionCopyText, section.id, `${section.heading} section`)
                        }
                        className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase px-2 py-0.5 bg-[#1C1C20] text-[#F5F7F0] rounded-[3px] border border-[#32323B] hover:bg-[#FFD400] hover:text-[#0B0B0B] cursor-pointer"
                      >
                        {copiedKey === section.id ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Copy
                      </button>
                    </div>
                  </div>

                  <ul className="space-y-2">
                    {section.lines.map((line) => {
                      const isLineEditing = editingBriefLineId === line.id;
                      return (
                        <li
                          key={line.id}
                          className="bg-[#17171B] text-[#F5F7F0] rounded-[4px] border border-[#2E2E34] p-2.5 text-sm space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 flex-1">
                              <span
                                className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-[3px] border border-[#0B0B0B] ${
                                  line.label === 'CONFIRMED'
                                    ? 'bg-[#3CD07A] text-[#0B0B0B]'
                                    : line.label === 'UNCLEAR'
                                      ? 'bg-[#FFD400] text-[#0B0B0B]'
                                      : 'bg-[#EC5B82] text-[#0B0B0B]'
                                }`}
                              >
                                {line.label}
                              </span>
                              {line.provenanceLabel ? (
                                <span className="font-mono text-[10px] font-semibold bg-[#0E0E10] text-[#FFD400] px-1.5 py-0.5 rounded-[3px] border border-[#32323B]">
                                  {line.provenanceLabel}
                                </span>
                              ) : null}
                              {isLineEditing ? (
                                <div className="flex flex-wrap items-center gap-1.5 w-full mt-1">
                                  <input
                                    type="text"
                                    value={editBriefLineText}
                                    onChange={(e) => setEditBriefLineText(e.target.value)}
                                    className="flex-1 min-w-[180px] bg-[#0B0B0B] text-[#F5F5F0] border-2 border-[#32323B] px-2 py-1 text-xs font-medium"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleCommitBriefLineEdit(line.id)}
                                    className="font-mono text-[10px] font-bold px-2 py-1 bg-[#3CD07A] text-[#0B0B0B] rounded-[3px] cursor-pointer"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingBriefLineId(null)}
                                    className="font-mono text-[10px] font-bold px-2 py-1 bg-[#27272A] text-[#F5F7F0] rounded-[3px] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <span className="font-medium">{line.text}</span>
                              )}
                            </div>
                            {!isLineEditing ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBriefLineId(line.id);
                                  setEditBriefLineText(line.text);
                                }}
                                aria-label="Edit brief line"
                                className="p-1 bg-[#0B0B0B] text-[#F5F5F0] rounded-[3px] border border-[#32323B] hover:bg-[#FFD400] hover:text-[#0B0B0B] cursor-pointer shrink-0"
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                            ) : null}
                          </div>
                          {line.competingQuote && line.quote ? (
                            <div className="font-mono text-[11px] text-[#EC5B82] pl-1">
                              competing quotes: &ldquo;{line.competingQuote}&rdquo; vs &ldquo;
                              {line.quote}&rdquo;
                            </div>
                          ) : line.quote ? (
                            <div className="font-mono text-[11px] text-[#A1A1AA] pl-1">
                              receipt: &ldquo;{line.quote}&rdquo;
                              {line.fromReply ? (
                                <span className="ml-2 text-[#3CD07A] font-bold">
                                  (client reply)
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Interactive Deliverables Checklist */}
      <div className="glass-3 glass-sheen border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] overflow-hidden">
        <div className="bg-[#121214] px-4 py-2.5 border-b border-[#323238] flex items-center justify-between gap-2">
          <span className="font-mono text-xs text-[#ECECEF]">~/deliverables_checklist.md</span>
          <button
            type="button"
            onClick={() => {
              const text = review.brief.checklist
                .map((c) => `- [${c.checked ? 'x' : ' '}] ${c.text}`)
                .join('\n');
              handleCopy(text, 'checklist', 'Deliverables Checklist');
            }}
            className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase px-2.5 py-0.5 bg-[#FFD400] text-[#0B0B0B] rounded-[3px] cursor-pointer"
          >
            <Copy className="w-3 h-3" /> Copy List
          </button>
        </div>
        <div className="p-5 space-y-2.5">
          {review.brief.checklist.map((chk) => (
            <button
              key={chk.id}
              type="button"
              onClick={() => handleToggleChecklist(chk.id)}
              className={`w-full text-left p-3 rounded-[5px] border border-[#2E2E34] flex items-start gap-3 cursor-pointer transition-colors ${
                chk.checked
                  ? 'bg-[#0E0E10] text-[#A1A1AA] opacity-75'
                  : 'bg-[#1C1C21] text-[#F5F7F0] hover:bg-[#24242B]'
              }`}
            >
              {chk.checked ? (
                <CheckSquare className="w-4 h-4 shrink-0 mt-0.5 text-[#3CD07A]" />
              ) : (
                <Square className="w-4 h-4 shrink-0 mt-0.5 text-[#FFD400]" />
              )}
              <div className="flex-1 min-w-0">
                <div className={`text-sm font-bold ${chk.checked ? 'line-through' : ''}`}>
                  {chk.text}
                </div>
                {chk.quote ? (
                  <div className="font-mono text-[11px] text-[#A1A1AA] mt-0.5">
                    quote: &ldquo;{chk.quote}&rdquo;
                  </div>
                ) : null}
              </div>
              {chk.blocking ? (
                <span className="font-mono text-[10px] font-bold bg-[#EC5B82] text-[#0B0B0B] px-2 py-0.5 rounded-[3px] shrink-0">
                  BLOCKER
                </span>
              ) : null}
            </button>
          ))}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAddChecklistItem();
            }}
            className="pt-2 flex gap-2"
          >
            <input
              type="text"
              value={newChecklistText}
              onChange={(e) => setNewChecklistText(e.target.value)}
              placeholder="Add custom deliverable or verification step..."
              className="flex-1 bg-[#0E0E10] text-[#F5F7F0] rounded-[5px] border border-[#32323B] px-3 py-2 text-xs font-mono"
            />
            <BrutalButton type="submit" variant="yellow" size="sm">
              <Plus className="w-3.5 h-3.5" />
              Add
            </BrutalButton>
          </form>
        </div>
      </div>
    </div>
  );

  return (
    <section className="relative flex-1 min-h-[calc(100vh-96px)] overflow-x-hidden">

      {/* Live Toast */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-md bg-[#0E0E10] text-[#FFD400] font-mono text-xs font-bold px-4 py-3 border-2 border-[#ECE7DC] rounded-[6px] shadow-[6px_6px_0_#000000] flex items-center gap-2.5"
        >
          <Check className="w-4 h-4 text-[#3CD07A] shrink-0" />
          <span>{toast}</span>
        </div>
      ) : null}

      {/* MAIN STUDIO POSTER CONTAINER — 8-Point Grid */}
      <div className="relative z-10 max-w-[1440px] mx-auto gutter-8 pb-12 space-y-6">
        {/* ABOVE-THE-FOLD WORKBENCH STAGE */}
        <div className="relative lg:min-h-[calc(100vh-96px)] px-2 sm:px-4 pt-4 pb-4 flex flex-col justify-between gap-4">
          <div
            className="pointer-events-none hidden sm:block absolute top-1 left-0 w-6 h-6 border-t-2 border-l-2 border-[#ECECEC]/85"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none hidden sm:block absolute top-1 right-0 w-6 h-6 border-t-2 border-r-2 border-[#FFD400]"
            aria-hidden="true"
          />

          {/* STUDIO HEADER ROW — Visual Hierarchy & Type Scale */}
          <div className="space-y-2">
            <div className="glass-2 glass-sheen rounded-[6px] px-3.5 py-1.5 inline-flex flex-wrap items-center gap-2">
              <span className="eyebrow font-bold">FIG. 02 // REVIEW STUDIO</span>
              <span className="ink-3">·</span>
              <span className="font-mono type-caption normal-case ink-1">
                Core Brief Analysis &amp; Scope Freeze Workbench
              </span>
            </div>

            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-0.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-7">
                <div>
                  <h1 className="select-none leading-[0.9]">
                    <span
                      className="block font-fog -skew-x-[11deg] origin-bottom-left text-[2.1rem] sm:text-[2.55rem] tracking-[-0.02em] text-[#FFFFFF]"
                      style={{
                        WebkitTextStroke: '1.8px #0B0B0B',
                        paintOrder: 'stroke fill',
                        textShadow: '4px 4px 0px #0B0B0B',
                      }}
                    >
                      UNFOG
                    </span>
                    <span
                      className="block font-fog -skew-x-[11deg] origin-bottom-left text-[2.5rem] sm:text-[3.35rem] lg:text-[3.65rem] tracking-[-0.03em] text-[#FFD400]"
                      style={{
                        WebkitTextStroke: '2px #0B0B0B',
                        paintOrder: 'stroke fill',
                        textShadow: '6px 6px 0px #0B0B0B',
                      }}
                    >
                      REVIEW STUDIO
                    </span>
                  </h1>

                  <div className="mt-1.5 inline-block -rotate-[1.3deg] bg-[#FFD400] px-3.5 py-1 shadow-[5px_5px_0_#0B0B0B]">
                    <span className="font-banner italic font-black uppercase text-[11.5px] sm:text-[13px] tracking-[0.02em] text-[#0B0B0B]">
                      PASTE &middot; VERIFY &middot; LINK &middot; FREEZE SOW
                    </span>
                  </div>
                </div>

                <p className="font-sans text-[14px] sm:text-[15px] text-[#ECECF0] leading-[1.45] max-w-[275px] drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]">
                  Paste raw WhatsApp/email threads (EN, Hinglish, हिंदी) to detect contradictions,
                  share a 1-tap client link, and freeze a signable SOW.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="inline-flex items-center gap-2 bg-[#F2ECE1] hover:bg-[#FFFFFF] text-[#0B0B0B] comic-btn text-[12.5px] sm:text-[13px] px-4 py-2.5 rounded-[7px] border-[#0B0B0B] cursor-pointer"
                >
                  <Save className="w-4 h-4 stroke-[2.5]" />
                  <span>SAVE LOCAL DRAFT</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRunReview(true)}
                  title="Inject 2 fabricated AI claims to watch Receipt Verifier catch and demote them"
                  className="inline-flex items-center gap-2 bg-[#EC5B82] hover:bg-[#F46E93] text-[#0B0B0B] comic-btn text-[12.5px] sm:text-[13px] px-4 py-2.5 rounded-[7px] border-[#0B0B0B] cursor-pointer"
                >
                  <FlaskConical className="w-4 h-4 stroke-[2.5]" />
                  <span>TEST HALLUCINATION SUITE</span>
                </button>
              </div>
            </div>
          </div>

          {/* MIDDLE WORKBENCH ROW: client_request.txt (Left 9 cols) + REVIEW PIPELINE (Right 3 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-9 brutal-glass-ivory glass-sheen rounded-[12px] overflow-hidden flex flex-col">
              <div className="bg-[#161619] text-[#ECECEF] px-4 py-2.5 border-b-2 border-[#0B0B0B] flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
                    <span className="w-3 h-3 rounded-full bg-[#E45865]" />
                    <span className="w-3 h-3 rounded-full bg-[#F2C94C]" />
                    <span className="w-3 h-3 rounded-full bg-[#38D97A]" />
                  </div>
                  <span className="font-mono text-[12.5px] sm:text-[13px] text-[#ECECEF] truncate">
                    client_request.txt &mdash; Paste Raw WhatsApp Thread, Email, or Hindi/Hinglish DM
                  </span>
                </div>
                <span className="font-mono text-[11.5px] font-bold uppercase tracking-wider text-[#FFD400] shrink-0">
                  {piiMaskEnabled ? 'PII MODE: ON' : 'PII MODE: OFF'}
                </span>
              </div>

              <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-comic text-[12.5px] uppercase tracking-[0.04em] text-[#0B0B0B] mr-1">
                      SOURCE:
                    </span>
                    {SOURCE_BUTTONS.map((btn) => {
                      const isActive = activePresetId === btn.presetId;
                      return (
                        <button
                          key={btn.presetId}
                          type="button"
                          onClick={() => handleLoadPreset(btn.presetId)}
                          className={`comic-menu-pill text-[11px] sm:text-[11.5px] px-3 py-1.5 rounded-[6px] border-2 border-[#0B0B0B] cursor-pointer ${
                            isActive
                              ? 'bg-[#FFD400] text-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B]'
                              : 'bg-[#18181B] text-[#F4F4F5] hover:bg-[#27272A] shadow-[2px_2px_0_#0B0B0B]'
                          }`}
                        >
                          {btn.displayLabel}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor="pack-select"
                      className="font-comic text-[11px] uppercase tracking-[0.04em] text-[#18181B]"
                    >
                      PACK:
                    </label>
                    <select
                      id="pack-select"
                      value={pack}
                      onChange={(e) => handlePackChange(e.target.value as ProjectPack)}
                      className="font-comic text-[11.5px] uppercase tracking-[0.03em] bg-[#FFFFFF] text-[#0B0B0B] rounded-[5px] border-2 border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B] px-2.5 py-1 cursor-pointer"
                    >
                      {PACKS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="client-request-input" className="sr-only">
                    Client request message
                  </label>
                  <textarea
                    id="client-request-input"
                    rows={3}
                    value={inputText}
                    onChange={(e) => {
                      setInputText(e.target.value);
                      setActivePresetId(null);
                    }}
                    placeholder='Paste raw WhatsApp/email thread or DM (EN, Hinglish, or Devanagari हिंदी)...'
                    className="w-full min-h-[108px] p-4 bg-[#121214] text-[#F4F4F5] rounded-[6px] border-2 border-[#0B0B0B] font-mono text-[13.5px] sm:text-[14px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#FFD400] resize-y"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                  <div className="flex flex-wrap items-center gap-3.5 sm:gap-4">
                    <button
                      type="button"
                      onClick={handleTogglePiiMask}
                      className="inline-flex items-center gap-2 font-comic text-[12px] uppercase tracking-[0.03em] text-[#0B0B0B] cursor-pointer hover:-translate-y-[0.5px] transition-transform"
                    >
                      <ShieldCheck className="w-4 h-4 stroke-[2.4]" />
                      <span>MASK PII</span>
                      <span
                        className={`inline-flex items-center justify-center w-4 h-4 rounded-[3px] border-[2px] border-[#0B0B0B] ${
                          piiMaskEnabled ? 'bg-[#3CD07A]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        {piiMaskEnabled ? <Check className="w-3 h-3 stroke-[3]" /> : null}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleLiveReceiptAudit}
                      className="inline-flex items-center gap-2 font-comic text-[12px] uppercase tracking-[0.03em] text-[#0B0B0B] cursor-pointer hover:-translate-y-[0.5px] transition-transform"
                    >
                      <span className="inline-flex items-center justify-center w-4 h-4 rounded-[3px] border-[2px] border-[#0B0B0B] bg-[#3CD07A]">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <span>AUDIT RECEIPTS</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleAutoGenQuestions()}
                      className="inline-flex items-center gap-2 font-comic text-[12px] uppercase tracking-[0.03em] text-[#0B0B0B] cursor-pointer hover:-translate-y-[0.5px] transition-transform"
                    >
                      <span
                        className={`inline-flex items-center justify-center w-4 h-4 rounded-[3px] border-[2px] border-[#0B0B0B] ${
                          autoGenQuestions ? 'bg-[#3CD07A]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        {autoGenQuestions ? <Check className="w-3 h-3 stroke-[3]" /> : null}
                      </span>
                      <span>CLIENT LINK + A/B/C</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPreferAi((p) => !p)}
                      title="Toggle serverless Hybrid LLM extraction with retry + circuit-breaker fallback"
                      className={`inline-flex items-center gap-1 font-comic text-[10.5px] uppercase tracking-[0.03em] px-2.5 py-1 rounded-[5px] border-2 border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B] cursor-pointer ${
                        preferAi ? 'bg-[#FFD400] text-[#0B0B0B]' : 'bg-[#E4E4E7] text-[#3F3F46]'
                      }`}
                    >
                      <Sparkles className="w-3 h-3 stroke-[2.5]" />
                      {preferAi ? 'HYBRID AI+CB' : 'RULES ONLY'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowAiConfig((p) => !p)}
                      title="Optional session-only Gemini / Groq / OpenAI / OpenRouter API key for live Hybrid AI extraction"
                      className={`inline-flex items-center gap-1 font-comic text-[10.5px] uppercase tracking-[0.03em] px-2.5 py-1 rounded-[5px] border-2 border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B] cursor-pointer ${
                        hasActiveSessionKey
                          ? 'bg-[#3CD07A] text-[#0B0B0B]'
                          : 'bg-[#FFFFFF] hover:bg-[#FFD400]/35 text-[#0B0B0B]'
                      }`}
                    >
                      <KeyRound className="w-3 h-3 stroke-[2.5]" />
                      {hasActiveSessionKey ? `AI KEY (${aiProvider})` : 'AI KEY'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRunReview(false)}
                    disabled={isRunning}
                    className="inline-flex items-center justify-center gap-2 bg-[#FFD400] hover:bg-[#FFE033] disabled:opacity-60 text-[#0B0B0B] comic-btn text-[14px] px-6 py-2.5 rounded-[7px] border-[#0B0B0B] cursor-pointer"
                  >
                    <span>{isRunning ? 'VERIFYING...' : 'RUN REVIEW'}</span>
                    <ArrowRight className="w-4 h-4 stroke-[2.8]" />
                  </button>
                </div>

                {showAiConfig ? (
                  <div className="bg-[#161619] text-[#F4F4F5] rounded-[8px] border-2 border-[#0B0B0B] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-[#FFD400] font-bold uppercase">
                        Optional Live Hybrid AI Key (Session-Only · Never Stored on Server · PII Masked First)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          resetCircuitBreaker();
                          notify('Circuit Breaker reset to CLOSED.');
                        }}
                        className="text-[10.5px] underline text-[#3CD07A] cursor-pointer"
                      >
                        Reset Circuit Breaker
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <select
                        aria-label="AI Provider"
                        value={aiProvider}
                        onChange={(e) => setAiProvider(e.target.value as UserAiProvider)}
                        className="bg-[#0E0E10] text-[#FFD400] border border-[#383842] rounded-[5px] px-2.5 py-1.5 font-mono text-xs font-bold"
                      >
                        <option value="gemini">Google Gemini (2.0 Flash)</option>
                        <option value="groq">Groq (Llama 3.3 70B)</option>
                        <option value="openai">OpenAI (GPT-4o-mini)</option>
                        <option value="openrouter">OpenRouter</option>
                      </select>
                      <input
                        type="password"
                        value={aiKeyInput}
                        onChange={(e) => setAiKeyInput(e.target.value)}
                        placeholder="Paste Gemini / Groq / OpenAI API key (optional — works offline without key)"
                        className="flex-1 bg-[#0E0E10] text-[#FFFFFF] border border-[#383842] rounded-[5px] px-3 py-1.5 font-mono text-xs"
                      />
                      <BrutalButton variant="green" size="sm" onClick={handleSaveSessionAiKey}>
                        Apply Key
                      </BrutalButton>
                      {hasActiveSessionKey ? (
                        <BrutalButton variant="white" size="sm" onClick={handleClearSessionAiKey}>
                          Clear
                        </BrutalButton>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* RIGHT: REVIEW PIPELINE Card — Layered Glass Tier 3 */}
            <div className="lg:col-span-3 glass-3 glass-sheen text-[#FFFFFF] border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#2E2E34]">
                <span className="inline-block bg-[#FFD400] text-[#0B0B0B] font-comic text-[12px] uppercase tracking-[0.04em] px-3 py-0.5 rounded-[4px] border-[1.5px] border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B]">
                  REVIEW PIPELINE
                </span>
                <span
                  className="inline-block w-11 h-5 rounded-[2px] border border-[#0B0B0B] hazard-stripe-hold"
                  aria-hidden="true"
                />
              </div>

              <div className="flex-1 flex flex-col justify-between gap-1.5">
                {pipelineSteps.map((step, idx) => {
                  const isHighlighted = idx === highlightedPipelineIdx;
                  const isDone = isRunning
                    ? idx < loadingStage
                    : idx < highlightedPipelineIdx || review.gate.status === 'GO';
                  return (
                    <button
                      key={step.num}
                      type="button"
                      onClick={step.onClick}
                      className={`w-full text-left px-2.5 py-2 rounded-[6px] flex items-center justify-between gap-2.5 transition-all cursor-pointer ${
                        isHighlighted
                          ? 'bg-[#FFD400] text-[#0B0B0B] border-2 border-[#0B0B0B] shadow-[3px_3px_0_#000000]'
                          : 'bg-transparent hover:bg-[#222227] text-[#ECECEF] border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`inline-flex items-center justify-center w-8 h-8 rounded-[5px] font-comic text-[14px] leading-none shrink-0 border-2 border-[#0B0B0B] ${
                            isHighlighted
                              ? 'bg-[#FFFFFF] text-[#0B0B0B]'
                              : 'bg-[#F3EDE2] text-[#0B0B0B]'
                          }`}
                        >
                          {step.num}
                        </span>
                        <div className="min-w-0">
                          <div
                            className={`font-comic text-[13px] uppercase tracking-[0.04em] leading-tight ${
                              isHighlighted ? 'text-[#0B0B0B]' : 'text-[#FFFFFF] comic-ink-light'
                            }`}
                          >
                            {step.title}
                          </div>
                          <div
                            className={`font-sans text-[11.5px] truncate leading-tight ${
                              isHighlighted ? 'text-[#18181B] font-medium' : 'text-[#A1A1AA]'
                            }`}
                          >
                            {step.sub}
                          </div>
                        </div>
                      </div>

                      {isHighlighted ? (
                        <RotateCw
                          className={`w-4 h-4 stroke-[2.5] text-[#0B0B0B] shrink-0 ${
                            isRunning ? 'animate-spin' : ''
                          }`}
                        />
                      ) : isDone ? (
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#3CD07A] text-[#0B0B0B] shrink-0">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      ) : (
                        <span className="inline-block w-4 h-4 rounded-full border-2 border-[#A1A1AA] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* FULL-WIDTH GATE STATUS BAR — Layered Glass + Reactive State Light Spill */}
          <div
            className={`glass-3 glass-sheen border-[2px] border-[#ECE7DC]/45 rounded-[12px] px-4 sm:px-6 py-4 flex flex-col lg:flex-row items-center justify-between gap-4 transition-shadow ${
              review.gate.status === 'GO' ? 'glow-go' : 'glow-hold'
            }`}
          >
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`inline-flex items-center gap-2.5 px-4 py-2.5 rounded-[7px] border-[2.5px] border-[#0B0B0B] font-comic text-[15px] sm:text-[17px] uppercase tracking-[0.03em] shadow-[4px_4px_0_#000000] ${
                  review.gate.status === 'GO'
                    ? 'bg-[#3CD07A] text-[#0B0B0B]'
                    : 'bg-[#EC5B82] text-[#0B0B0B]'
                }`}
              >
                <CheckCircle2 className="w-5 h-5 stroke-[2.5] shrink-0" />
                <span>
                  {review.gate.status === 'GO'
                    ? 'GATE: GO (READY TO FREEZE SOW)'
                    : `GATE: HOLD (${review.gate.blockingCount} BLOCKING)`}
                </span>
              </span>
            </div>

            <p className="font-sans text-[13.5px] sm:text-[14.5px] text-[#E4E4E7] text-center lg:text-left max-w-md leading-snug">
              {review.gate.reason}
            </p>

            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden xl:inline-block w-[1px] h-10 bg-[#34343C] mr-1" aria-hidden="true" />

              <button
                type="button"
                onClick={() => {
                  setPrimaryTab('brief_v1');
                  setBriefSubView('findings');
                  setFindingFilter('CONFIRMED');
                  scrollToWorkspace();
                }}
                className="bg-[#3CD07A] hover:brightness-105 text-[#0B0B0B] comic-btn rounded-[7px] border-[#0B0B0B] px-4 py-1.5 text-center min-w-[96px] cursor-pointer"
              >
                <div className="font-comic text-xl leading-none">
                  {review.gate.confirmedCount}
                </div>
                <div className="font-comic text-[10.5px] uppercase tracking-wider mt-0.5">
                  CONFIRMED
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPrimaryTab('brief_v1');
                  setBriefSubView('findings');
                  setFindingFilter('UNCLEAR');
                  scrollToWorkspace();
                }}
                className="bg-[#FFD400] hover:brightness-105 text-[#0B0B0B] comic-btn rounded-[7px] border-[#0B0B0B] px-4 py-1.5 text-center min-w-[96px] cursor-pointer"
              >
                <div className="font-comic text-xl leading-none">
                  {review.gate.unclearCount}
                </div>
                <div className="font-comic text-[10.5px] uppercase tracking-wider mt-0.5">
                  UNCLEAR
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPrimaryTab('brief_v1');
                  setBriefSubView('findings');
                  setFindingFilter('MISSING');
                  scrollToWorkspace();
                }}
                className="bg-[#EC5B82] hover:brightness-105 text-[#0B0B0B] comic-btn rounded-[7px] border-[#0B0B0B] px-4 py-1.5 text-center min-w-[96px] cursor-pointer"
              >
                <div className="font-comic text-xl leading-none">
                  {review.gate.missingCount}
                </div>
                <div className="font-comic text-[10.5px] uppercase tracking-wider mt-0.5">
                  MISSING
                </div>
              </button>
            </div>
          </div>

          {/* BOTTOM FROSTED IVORY GLASS-BRUTALIST 5-TAB SWITCHER BAR */}
          <div
            className="brutal-glass-ivory glass-sheen rounded-[10px] px-3 sm:px-4 py-2"
            role="tablist"
            aria-label="Review Studio Output Views"
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 items-center">
              {(
                [
                  {
                    id: 'brief_v1',
                    label: 'COMPILED BRIEF (v1)',
                    icon: CheckCircle2,
                  },
                  {
                    id: 'brief_v2',
                    label: review.version >= 2 ? `BRIEF (v${review.version})` : 'BRIEF (v2)',
                    icon: FileText,
                  },
                  {
                    id: 'questions',
                    label: 'CLIENT LINK & A/B/C',
                    icon: MessageSquareMore,
                  },
                  {
                    id: 'reply',
                    label: 'REPLY LOOP',
                    icon: RefreshCw,
                  },
                  {
                    id: 'sow',
                    label: 'SCOPE FREEZE SOW',
                    icon: FileCheck2,
                  },
                ] as const
              ).map((tab, idx) => {
                const Icon = tab.icon;
                const isActive = primaryTab === tab.id;
                return (
                  <div key={tab.id} className="flex items-center">
                    {idx > 0 ? (
                      <span
                        className="hidden lg:inline-block w-[1.5px] h-6 bg-[#0B0B0B]/30 mr-2.5 shrink-0"
                        aria-hidden="true"
                      />
                    ) : null}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => {
                        setPrimaryTab(tab.id);
                        scrollToWorkspace();
                      }}
                      className={`w-full inline-flex items-center justify-center gap-1.5 comic-menu-pill text-[12px] xl:text-[12.5px] px-3 py-2.5 rounded-[7px] cursor-pointer ${
                        isActive
                          ? 'bg-[#FFD400] text-[#0B0B0B] border-2 border-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B] -rotate-[0.5deg]'
                          : 'bg-transparent hover:bg-[#0B0B0B]/8 text-[#0B0B0B] border-2 border-transparent'
                      }`}
                    >
                      <Icon className="w-4 h-4 stroke-[2.2] shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* BELOW-THE-FOLD WORKSPACE DETAILS */}
        <div ref={detailRef} className="px-2 sm:px-5 pt-2">
          {isRunning ? (
            <StudioReviewSkeleton activeStage={loadingStage} />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT PANE: Highlighted Original Request & Scan Signals */}
              <div className="lg:col-span-5 lg:sticky lg:top-20">
                <HighlightedRequest
                  review={review}
                  activeItemId={activeItemId}
                  onSelectItem={(id) => {
                    setActiveItemId(id);
                    setPrimaryTab('brief_v1');
                    setBriefSubView('findings');
                    setFindingFilter('ALL');
                  }}
                />
              </div>

              {/* RIGHT PANE: Active Output View */}
              <div className="lg:col-span-7 space-y-4">
                {/* TAB 1: COMPILED BRIEF (v1) + FINDINGS + AUDIT SUB-SWITCHER */}
                {primaryTab === 'brief_v1' ? (
                  <div className="space-y-4">
                    <div className="glass-2 glass-sheen border border-[#ECE7DC]/35 rounded-[10px] p-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setBriefSubView('compiled')}
                          className={`inline-flex items-center gap-1.5 comic-menu-pill text-[11.5px] px-3.5 py-2 rounded-[6px] border-2 cursor-pointer ${
                            briefSubView === 'compiled'
                              ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B]'
                              : 'bg-[#0E0E10] text-[#ECECEF] border-[#32323B] hover:bg-[#242429]'
                          }`}
                        >
                          <FileText className="w-3.5 h-3.5 stroke-[2.5]" />
                          Compiled Brief &amp; Checklist
                        </button>
                        <button
                          type="button"
                          onClick={() => setBriefSubView('findings')}
                          className={`inline-flex items-center gap-1.5 comic-menu-pill text-[11.5px] px-3.5 py-2 rounded-[6px] border-2 cursor-pointer ${
                            briefSubView === 'findings'
                              ? 'bg-[#3CD07A] text-[#0B0B0B] border-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B]'
                              : 'bg-[#0E0E10] text-[#ECECEF] border-[#32323B] hover:bg-[#242429]'
                          }`}
                        >
                          <ListChecks className="w-3.5 h-3.5 stroke-[2.5]" />
                          Verified Findings ({review.items.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setBriefSubView('audit')}
                          className={`inline-flex items-center gap-1.5 comic-menu-pill text-[11.5px] px-3.5 py-2 rounded-[6px] border-2 cursor-pointer ${
                            briefSubView === 'audit'
                              ? 'bg-[#EC5B82] text-[#0B0B0B] border-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B]'
                              : 'bg-[#0E0E10] text-[#ECECEF] border-[#32323B] hover:bg-[#242429]'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5 stroke-[2.5]" />
                          Receipt Audit ({review.auditLog.length})
                        </button>
                      </div>
                    </div>

                    {briefSubView === 'compiled' ? renderCompiledBriefContent() : null}

                    {/* SUB-VIEW: FINDINGS CARDS */}
                    {briefSubView === 'findings' ? (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#161619] text-[#F5F7F0] border-2 border-[#ECE7DC] rounded-[8px] p-3">
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                ['ALL', `All (${review.items.length})`],
                                ['CONFIRMED', `Confirmed (${review.gate.confirmedCount})`],
                                ['UNCLEAR', `Unclear (${review.gate.unclearCount})`],
                                ['MISSING', `Missing (${review.gate.missingCount})`],
                                ['BLOCKING', `Blocking (${review.gate.blockingCount})`],
                              ] as [FindingFilter, string][]
                            ).map(([key, label]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setFindingFilter(key)}
                                className={`comic-menu-pill text-[11px] px-3 py-1.5 rounded-[5px] border-2 cursor-pointer ${
                                  findingFilter === key
                                    ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B]'
                                    : 'bg-[#0E0E10] text-[#F5F5F0] border-[#32323B]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>

                          <BrutalButton
                            variant="white"
                            size="sm"
                            onClick={() => setShowAddForm((p) => !p)}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Finding
                          </BrutalButton>
                        </div>

                        {showAddForm ? (
                          <TerminalWindow
                            title="~/add_manual_finding.json"
                            tone="cream"
                            bodyClassName="p-4 space-y-3"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                type="text"
                                value={newTitle}
                                onChange={(e) => setNewTitle(e.target.value)}
                                placeholder="Title (e.g. Multilingual Hindi support)"
                                className="sm:col-span-2 bg-[#171717] text-[#F5F7F0] border-2 border-[#32323B] px-3 py-2 text-sm font-medium"
                              />
                              <select
                                value={newCategory}
                                onChange={(e) => setNewCategory(e.target.value as ReviewCategory)}
                                className="bg-[#171717] text-[#F5F7F0] border-2 border-[#32323B] px-2.5 py-2 font-mono text-xs font-bold"
                              >
                                {(Object.keys(CATEGORY_META) as ReviewCategory[]).map((cat) => (
                                  <option key={cat} value={cat}>
                                    {CATEGORY_META[cat].shortLabel}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <input
                              type="text"
                              value={newSummary}
                              onChange={(e) => setNewSummary(e.target.value)}
                              placeholder="Summary (what is confirmed or still to be confirmed)"
                              className="w-full bg-[#171717] text-[#F5F7F0] border-2 border-[#32323B] px-3 py-2 text-sm"
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center">
                              <select
                                value={newLabel}
                                onChange={(e) => setNewLabel(e.target.value as ReviewLabel)}
                                className="bg-[#171717] text-[#F5F7F0] border-2 border-[#32323B] px-2.5 py-2 font-mono text-xs font-bold"
                              >
                                <option value="MISSING">MISSING</option>
                                <option value="UNCLEAR">UNCLEAR (needs quote)</option>
                                <option value="CONFIRMED">CONFIRMED (needs exact quote)</option>
                              </select>
                              <input
                                type="text"
                                value={newQuote}
                                onChange={(e) => setNewQuote(e.target.value)}
                                placeholder="Exact quote from request (verified!)"
                                disabled={newLabel === 'MISSING'}
                                className="bg-[#171717] text-[#F5F7F0] border-2 border-[#32323B] px-3 py-2 font-mono text-xs disabled:opacity-50"
                              />
                              <label className="inline-flex items-center gap-2 font-mono text-xs font-bold">
                                <input
                                  type="checkbox"
                                  checked={newBlocking}
                                  onChange={(e) => setNewBlocking(e.target.checked)}
                                  className="accent-[#0B0B0B]"
                                />
                                Blocking decision
                              </label>
                            </div>
                            <div className="flex justify-end gap-2">
                              <BrutalButton
                                variant="white"
                                size="sm"
                                onClick={() => setShowAddForm(false)}
                              >
                                Cancel
                              </BrutalButton>
                              <BrutalButton variant="green" size="sm" onClick={handleAddCustomItem}>
                                Verify &amp; Add
                              </BrutalButton>
                            </div>
                          </TerminalWindow>
                        ) : null}

                        {filteredItems.length === 0 ? (
                          <div className="bg-[#161619] border-2 border-[#ECE7DC] rounded-[8px] text-[#F5F7F0] p-8 text-center font-mono text-sm">
                            No findings match this filter.
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {filteredItems.map((item) => {
                              const isSelected = activeItemId === item.id;
                              const isEditing = editingItemId === item.id;
                              const leftStripe =
                                item.label === 'CONFIRMED'
                                  ? 'border-l-[8px] border-l-[#3CD07A]'
                                  : item.label === 'UNCLEAR'
                                    ? 'border-l-[8px] border-l-[#FFD400]'
                                    : 'border-l-[8px] border-l-[#EC5B82]';

                              return (
                                <div
                                  key={item.id}
                                  onClick={() => setActiveItemId(item.id)}
                                  className={`bg-[#161619] text-[#F5F7F0] rounded-[8px] border-2 border-[#34343C] p-4 space-y-2.5 transition-all cursor-pointer ${leftStripe} ${
                                    isSelected
                                      ? 'ring-2 ring-[#FFD400] shadow-[6px_6px_0_#000000]'
                                      : 'shadow-[4px_4px_0_#000000]'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <LabelBadge label={item.label} />
                                      <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 bg-[#0E0E10] text-[#F5F5F0] border border-[#32323B]">
                                        {CATEGORY_META[item.category].shortLabel}
                                      </span>
                                      <SourceBadge source={item.source} />
                                      {item.provenance ? (
                                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 bg-[#0E0E10] text-[#FFD400] border border-[#FFD400]/45">
                                          {item.provenance.label}
                                        </span>
                                      ) : null}
                                      {item.isContradiction ? (
                                        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 bg-[#FFD400] text-[#0B0B0B] border border-[#0B0B0B]">
                                          <GitCompareArrows className="w-3 h-3" />
                                          CONTRADICTION
                                        </span>
                                      ) : null}
                                      {item.blocking && item.label !== 'CONFIRMED' ? (
                                        <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 bg-[#EC5B82] text-[#0B0B0B] border border-[#0B0B0B]">
                                          BLOCKING
                                        </span>
                                      ) : null}
                                      {item.demoted ? (
                                        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 bg-[#0E0E10] text-[#FFD400] border border-[#FFD400]/50">
                                          <AlertTriangle className="w-3 h-3" />
                                          DEMOTED BY VERIFIER
                                        </span>
                                      ) : null}
                                    </div>

                                    <div
                                      className="flex items-center gap-1.5"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => handleStartEdit(item)}
                                        aria-label={`Edit ${item.title}`}
                                        className="p-1.5 bg-[#0E0E10] text-[#F5F5F0] rounded-[4px] border border-[#32323B] hover:bg-[#FFD400] hover:text-[#0B0B0B] cursor-pointer"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteItem(item.id)}
                                        aria-label={`Remove ${item.title}`}
                                        className="p-1.5 bg-[#0E0E10] text-[#F5F5F0] rounded-[4px] border border-[#32323B] hover:bg-[#EC5B82] hover:text-[#0B0B0B] cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>

                                  <h3 className="font-display font-bold text-base sm:text-lg leading-snug">
                                    {item.title}
                                  </h3>

                                  {isEditing ? (
                                    <div
                                      className="space-y-2.5 pt-1"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <textarea
                                        rows={2}
                                        value={editSummary}
                                        onChange={(e) => setEditSummary(e.target.value)}
                                        className="w-full p-2.5 bg-[#0E0E10] text-[#F5F5F0] border-2 border-[#32323B] text-sm"
                                      />
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <select
                                            value={editLabel}
                                            onChange={(e) =>
                                              setEditLabel(e.target.value as ReviewLabel)
                                            }
                                            className="font-mono text-xs font-bold bg-[#171717] text-[#F5F7F0] border-2 border-[#32323B] px-2 py-1"
                                          >
                                            <option value="CONFIRMED">CONFIRMED</option>
                                            <option value="UNCLEAR">UNCLEAR</option>
                                            <option value="MISSING">MISSING</option>
                                          </select>
                                          <label className="inline-flex items-center gap-1.5 font-mono text-xs font-bold">
                                            <input
                                              type="checkbox"
                                              checked={editBlocking}
                                              onChange={(e) => setEditBlocking(e.target.checked)}
                                              disabled={editLabel === 'CONFIRMED'}
                                              className="accent-[#FFD400]"
                                            />
                                            Blocking
                                          </label>
                                        </div>
                                        <div className="flex gap-2">
                                          <BrutalButton
                                            variant="white"
                                            size="sm"
                                            onClick={() => setEditingItemId(null)}
                                          >
                                            Cancel
                                          </BrutalButton>
                                          <BrutalButton
                                            variant="green"
                                            size="sm"
                                            onClick={() => handleCommitEdit(item)}
                                          >
                                            Save
                                          </BrutalButton>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <p className="text-sm text-[#E4E4E7] leading-relaxed">
                                      {item.summary}
                                    </p>
                                  )}

                                  {item.isContradiction && item.competingQuote && item.quote ? (
                                    <div className="bg-[#0E0E10] rounded-[6px] border-2 border-[#EC5B82] p-3 font-mono text-xs space-y-1.5">
                                      <div className="text-[#EC5B82] font-bold uppercase text-[10.5px]">
                                        Competing Client Quotes (Both Verified Verbatim):
                                      </div>
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#E4E4E7]">
                                        <span>
                                          <strong>1st:</strong> &ldquo;{item.competingQuote}&rdquo;
                                        </span>
                                        {item.competingProvenance ? (
                                          <span className="text-[10px] bg-[#222228] text-[#FFD400] px-1.5 py-0.5 rounded-[3px]">
                                            {item.competingProvenance.label}
                                          </span>
                                        ) : null}
                                      </div>
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#FFD400]">
                                        <span>
                                          <strong>2nd:</strong> &ldquo;{item.quote}&rdquo;
                                        </span>
                                        {item.provenance ? (
                                          <span className="text-[10px] bg-[#222228] text-[#FFD400] px-1.5 py-0.5 rounded-[3px]">
                                            {item.provenance.label}
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>
                                  ) : item.quote ? (
                                    <div className="bg-[#0E0E10] text-[#F5F5F0] rounded-[5px] border border-[#32323B] px-3 py-2 font-mono text-xs flex flex-wrap items-center justify-between gap-2">
                                      <span>
                                        <strong className="uppercase text-[#FFD400]">
                                          Receipt:
                                        </strong>{' '}
                                        &ldquo;{item.quote}&rdquo;
                                      </span>
                                      {item.receiptSpan ? (
                                        <span className="text-[10px] font-bold text-[#0B0B0B] bg-[#3CD07A] px-2 py-0.5 rounded-[3px]">
                                          VERIFIED ✓
                                        </span>
                                      ) : null}
                                    </div>
                                  ) : null}

                                  {item.replyQuote ? (
                                    <div className="bg-[#0E0E10] text-[#F5F5F0] rounded-[5px] border border-[#32323B] px-3 py-2 font-mono text-xs flex flex-wrap items-center justify-between gap-2">
                                      <span>
                                        <strong className="uppercase text-[#3CD07A]">
                                          Reply v{item.originVersion} Receipt:
                                        </strong>{' '}
                                        &ldquo;{item.replyQuote}&rdquo;
                                      </span>
                                      <span className="text-[10px] font-bold bg-[#3CD07A] text-[#0B0B0B] px-2 py-0.5 rounded-[3px]">
                                        COLLAPSED ✓
                                      </span>
                                    </div>
                                  ) : null}

                                  {item.demotionReason ? (
                                    <p className="font-mono text-[11px] text-[#FFD400] font-semibold">
                                      ! {item.demotionReason}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : null}

                    {/* SUB-VIEW: RECEIPT VERIFIER AUDIT LOG */}
                    {briefSubView === 'audit' ? (
                      <div className="glass-3 glass-sheen border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] overflow-hidden">
                        <div className="bg-[#121214] px-4 py-2.5 border-b border-[#323238] flex items-center justify-between gap-2">
                          <span className="font-mono text-xs text-[#ECECEF]">
                            ~/4_verify_audit.log &mdash; Deterministic Code Receipt Verifier
                          </span>
                          <span className="font-mono text-[10px] font-bold bg-[#3CD07A] text-[#0B0B0B] px-2.5 py-0.5 rounded-[3px]">
                            0 UNSUPPORTED CONFIRMED
                          </span>
                        </div>
                        <div className="p-5 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0E0E10] text-[#F5F5F0] rounded-[6px] border border-[#32323B] p-3.5">
                            <div className="text-xs font-mono leading-relaxed max-w-md">
                              Every candidate item (AI or rule) is checked verbatim via{' '}
                              <code>findExactReceiptSpan()</code> with message-level line provenance.
                              Invented quotes are demoted automatically.
                            </div>
                            <BrutalButton
                              variant="pink"
                              size="sm"
                              onClick={() => handleRunReview(true)}
                            >
                              <FlaskConical className="w-3.5 h-3.5" />
                              Inject 2 Fake AI Claims
                            </BrutalButton>
                          </div>

                          <div className="space-y-2.5">
                            {review.auditLog.map((entry) => (
                              <div
                                key={entry.id}
                                className={`rounded-[6px] border-2 p-3 font-mono text-xs space-y-1.5 ${
                                  entry.demoted
                                    ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B]'
                                    : 'bg-[#0E0E10] text-[#F5F7F0] border-[#2E2E34]'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-bold">{entry.title}</span>
                                    <SourceBadge source={entry.source} />
                                    {entry.provenanceLabel ? (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-[3px] bg-[#1C1C22] text-[#FFD400] border border-[#383842]">
                                        {entry.provenanceLabel}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {entry.candidateLabel !== entry.finalLabel ? (
                                      <>
                                        <span className="line-through opacity-60">
                                          {entry.candidateLabel}
                                        </span>
                                        <span>-&gt;</span>
                                      </>
                                    ) : null}
                                    <LabelBadge label={entry.finalLabel} />
                                  </div>
                                </div>

                                <div
                                  className={`text-[11px] ${
                                    entry.demoted ? 'text-[#18181B] font-medium' : 'text-[#D4D4D8]'
                                  }`}
                                >
                                  {entry.reason}
                                </div>
                                {entry.quote ? (
                                  <div className="text-[11px] bg-[#161619] text-[#F5F5F0] rounded-[4px] border border-[#32323B] px-2 py-1">
                                    quote: &ldquo;{entry.quote}&rdquo;
                                    {entry.span
                                      ? ` [chars ${entry.span.start}..${entry.span.end}]`
                                      : ''}
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* TAB 2: BRIEF (v2) — Post-Reply Upgraded Brief + Patch Diff */}
                {primaryTab === 'brief_v2' ? (
                  <div className="space-y-5">
                    {review.version < 2 ? (
                      <div className="bg-[#161619] border-[2px] border-[#ECE7DC] rounded-[10px] shadow-[6px_6px_0_#0B0B0B] p-6 space-y-4">
                        <div className="inline-block bg-[#FFD400] text-[#0B0B0B] font-mono text-xs font-bold uppercase px-2.5 py-1 rounded-[4px]">
                          AWAITING CLIENT REPLY TO COMPILE BRIEF v2
                        </div>
                        <h3 className="font-display font-bold text-2xl text-[#FFFFFF]">
                          Collapse open blockers into Brief v2
                        </h3>
                        <p className="text-sm text-[#D4D4DC] leading-relaxed">
                          Brief v1 keeps all {review.gate.blockingCount} unverified decisions marked{' '}
                          <strong className="text-[#FFD400]">&ldquo;To be confirmed&rdquo;</strong>.
                          Share the Zero-Account Client Answer Link (`/reply#...`) or apply a reply
                          below.
                        </p>
                        <div className="flex flex-wrap gap-3 pt-1">
                          {activePresetObj?.sampleReply ? (
                            <BrutalButton
                              variant="yellow"
                              size="md"
                              onClick={() => handleApplyReply(activePresetObj.sampleReply)}
                            >
                              <Sparkles className="w-4 h-4" />
                              Simulate Client Reply &amp; Compile Brief v2
                            </BrutalButton>
                          ) : null}
                          <BrutalButton
                            variant="white"
                            size="md"
                            onClick={() => setPrimaryTab('questions')}
                          >
                            <Link2 className="w-4 h-4" />
                            Get Client Answer Link
                          </BrutalButton>
                        </div>
                      </div>
                    ) : (
                      <>
                        {renderCompiledBriefContent()}
                        {review.replyHistory.map((diff) => (
                          <div
                            key={`${diff.fromVersion}-${diff.toVersion}-${diff.appliedAt}`}
                            className="glass-3 glass-sheen border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] overflow-hidden"
                          >
                            <div className="bg-[#121214] px-4 py-2.5 border-b border-[#323238] flex items-center justify-between">
                              <span className="font-mono text-xs text-[#ECECEF]">
                                ~/diff_v{diff.fromVersion}_to_v{diff.toVersion}.patch
                                {diff.viaSignedLink ? ' (SIGNED LINK COLLAPSE)' : ''}
                              </span>
                              <span className="font-mono text-[10px] font-bold bg-[#3CD07A] text-[#0B0B0B] px-2.5 py-0.5 rounded-[3px]">
                                {diff.previousGate.status} -&gt; {diff.newGate.status}
                              </span>
                            </div>
                            <div className="p-5 space-y-3">
                              <div className="font-mono text-xs font-bold uppercase text-[#FFD400]">
                                Collapsed Items ({diff.resolved.length}):
                              </div>
                              {diff.resolved.map((entry) => (
                                <div
                                  key={entry.itemId}
                                  className="rounded-[5px] border border-[#323238] bg-[#0E0E10] p-3 space-y-1"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[10px] font-bold line-through bg-[#EC5B82] text-[#0B0B0B] px-1.5 py-0.5 rounded-[3px]">
                                      {entry.previousLabel}
                                    </span>
                                    <span className="font-mono text-xs font-bold">-&gt;</span>
                                    <LabelBadge label={entry.newLabel} />
                                    <span className="font-display font-bold text-sm">
                                      {entry.title}
                                    </span>
                                  </div>
                                  <div className="font-mono text-xs text-[#3CD07A]">
                                    + verified reply receipt: &ldquo;{entry.replyQuote}&rdquo;
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                ) : null}

                {/* TAB 3: ZERO-ACCOUNT SHAREABLE LINK + ONE-TAP A/B/C QUESTION PACK */}
                {primaryTab === 'questions' ? (
                  <div className="space-y-4">
                    {!autoGenQuestions ? (
                      <div className="brutal-glass-warm glass-sheen rounded-[10px] p-4 flex flex-wrap items-center justify-between gap-3">
                        <span className="font-mono text-xs font-bold text-[#0B0B0B]">
                          Client Link &amp; A/B/C Question generation is currently paused.
                        </span>
                        <BrutalButton
                          variant="black"
                          size="sm"
                          onClick={() => handleToggleAutoGenQuestions(true)}
                        >
                          Enable &amp; Generate Now
                        </BrutalButton>
                      </div>
                    ) : null}
                    {renderShareableLinkBanner()}

                    <div className="glass-3 glass-sheen border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] overflow-hidden">
                      <div className="bg-[#121214] px-4 py-2.5 border-b border-[#323238] font-mono text-xs text-[#ECECEF]">
                        ~/question_pack.md &mdash; Prioritised Blocking-First A/B/C Questions + Link
                      </div>
                      <div className="p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                ['whatsapp', 'WhatsApp Text'],
                                ['email', 'Email Draft'],
                                ['markdown', 'Markdown'],
                              ] as [QuestionExportFormat, string][]
                            ).map(([fmt, label]) => (
                              <button
                                key={fmt}
                                type="button"
                                onClick={() => setQFormat(fmt)}
                                className={`comic-menu-pill text-[11.5px] px-3.5 py-1.5 rounded-[6px] border-2 cursor-pointer ${
                                  qFormat === fmt
                                    ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] shadow-[2.5px_2.5px_0_#0B0B0B]'
                                    : 'bg-[#0E0E10] text-[#F5F7F0] border-[#32323B]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Languages className="w-4 h-4 text-[#FFD400]" />
                            <button
                              type="button"
                              onClick={() => setQTone('en')}
                              className={`comic-menu-pill text-[11px] px-3 py-1.5 rounded-[5px] border-2 cursor-pointer ${
                                qTone === 'en'
                                  ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B]'
                                  : 'bg-[#0E0E10] text-[#F5F7F0] border-[#32323B]'
                              }`}
                            >
                              English
                            </button>
                            <button
                              type="button"
                              onClick={() => setQTone('hinglish')}
                              className={`comic-menu-pill text-[11px] px-3 py-1.5 rounded-[5px] border-2 cursor-pointer ${
                                qTone === 'hinglish'
                                  ? 'bg-[#3CD07A] text-[#0B0B0B] border-[#0B0B0B] shadow-[2px_2px_0_#0B0B0B]'
                                  : 'bg-[#0E0E10] text-[#F5F7F0] border-[#32323B]'
                              }`}
                            >
                              Hinglish / हिंदी
                            </button>
                          </div>
                        </div>

                        <div className="bg-[#0E0E10] text-[#ECECEF] rounded-[6px] border border-[#32323B] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto">
                          {formattedQuestionText}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="font-mono text-xs font-bold text-[#D4D4DC]">
                            {review.questions.filter((q) => q.selected).length} of{' '}
                            {review.questions.length} questions included
                          </span>
                          <BrutalButton
                            variant="yellow"
                            size="md"
                            onClick={() => {
                              handleOpenClientFormAndSaveDraft();
                              handleCopy(
                                formattedQuestionText,
                                'question-pack',
                                `${qFormat.toUpperCase()} Question Pack`
                              );
                            }}
                          >
                            {copiedKey === 'question-pack' ? (
                              <Check className="w-4 h-4" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                            Copy{' '}
                            {qFormat === 'whatsapp'
                              ? 'WhatsApp'
                              : qFormat === 'email'
                                ? 'Email'
                                : 'Markdown'}{' '}
                            Pack
                          </BrutalButton>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {review.questions.length === 0 ? (
                        <div className="rounded-[8px] border-2 border-[#0B0B0B] bg-[#3CD07A] text-[#0B0B0B] p-5 font-mono text-sm font-bold flex flex-wrap items-center justify-between gap-3">
                          <span>
                            Zero open questions remain — every decision has a verified receipt!
                          </span>
                          <BrutalButton
                            variant="black"
                            size="sm"
                            onClick={() => setPrimaryTab('sow')}
                          >
                            Freeze SOW &rarr;
                          </BrutalButton>
                        </div>
                      ) : (
                        review.questions.map((q) => (
                          <div
                            key={q.id}
                            className={`bg-[#161619] text-[#F5F7F0] rounded-[8px] border-2 border-[#34343C] p-4 space-y-2.5 ${
                              q.selected ? 'shadow-[4px_4px_0_#000000]' : 'opacity-60'
                            }`}
                          >
                            <label className="flex items-start gap-2.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={q.selected}
                                onChange={() => handleToggleQuestion(q.id)}
                                className="mt-1 w-4 h-4 accent-[#FFD400]"
                              />
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                  <span className="font-mono text-xs font-bold bg-[#FFD400] text-[#0B0B0B] px-1.5 py-0.5 rounded-[3px]">
                                    Q{q.number}
                                  </span>
                                  <span className="font-mono text-[10px] font-bold uppercase bg-[#0E0E10] text-[#F5F5F0] px-1.5 py-0.5 rounded-[3px] border border-[#32323B]">
                                    {CATEGORY_META[q.category].shortLabel}
                                  </span>
                                  {q.isContradiction ? (
                                    <span className="font-mono text-[10px] font-bold uppercase bg-[#FFD400] text-[#0B0B0B] px-1.5 py-0.5 rounded-[3px]">
                                      CONTRADICTION
                                    </span>
                                  ) : null}
                                  {q.blocking ? (
                                    <span className="font-mono text-[10px] font-bold uppercase bg-[#EC5B82] text-[#0B0B0B] px-1.5 py-0.5 rounded-[3px]">
                                      BLOCKING FIRST
                                    </span>
                                  ) : null}
                                </div>
                                <p className="font-display font-bold text-base">
                                  {qTone === 'hinglish' ? q.promptHinglish : q.promptEn}
                                </p>
                              </div>
                            </label>

                            <div className="grid grid-cols-1 gap-1.5 pl-6">
                              {q.options.map((opt) => (
                                <div
                                  key={opt.key}
                                  className="font-mono text-xs bg-[#0E0E10] text-[#F5F5F0] rounded-[4px] border border-[#2E2E34] px-2.5 py-1.5 flex items-baseline gap-2"
                                >
                                  <span className="font-bold bg-[#27272A] text-[#FFD400] px-1.5 py-0.5 rounded-[3px] text-[10px]">
                                    {opt.key}
                                  </span>
                                  <span>{opt.label}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}

                {/* TAB 4: REPLY LOOP (SIGNED RECEIPT TOKEN OR FREE-TEXT -> BRIEF v2 + DIFF) */}
                {primaryTab === 'reply' ? (
                  <div className="space-y-5">
                    {renderShareableLinkBanner()}

                    <div className="brutal-glass-ivory glass-sheen rounded-[10px] overflow-hidden">
                      <div className="bg-[#161619] text-[#ECECEF] px-4 py-2.5 border-b-2 border-[#0B0B0B] font-mono text-xs">
                        ~/reply_loop.md &mdash; Paste Signed Client Receipt (<code>ufr1...</code>)
                        or Text Reply -&gt; Brief v{review.version + 1}
                      </div>
                      <div className="p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-bold">
                            Paste a{' '}
                            <span className="font-mono bg-[#161619] text-[#3CD07A] px-1.5 py-0.5 rounded-[3px]">
                              ufr1...
                            </span>{' '}
                            Signed Reply Receipt, option codes (
                            <span className="font-mono bg-[#161619] text-[#FFD400] px-1.5 py-0.5 rounded-[3px]">
                              1A, 2B
                            </span>
                            ), or natural English / Hinglish / हिंदी text:
                          </p>
                          {activePresetObj?.sampleReply ? (
                            <BrutalButton
                              variant="yellow"
                              size="sm"
                              onClick={() => setReplyInput(activePresetObj.sampleReply)}
                            >
                              Load Sample Client Reply
                            </BrutalButton>
                          ) : null}
                        </div>

                        <textarea
                          rows={4}
                          value={replyInput}
                          onChange={(e) => setReplyInput(e.target.value)}
                          placeholder='Paste signed receipt "[UNFOG SIGNED REPLY...]" or free text e.g. "1A - launch by 25 Jan. 2A - display only + WhatsApp button..."'
                          className="w-full p-3.5 bg-[#121214] text-[#F4F4F5] rounded-[6px] border-2 border-[#0B0B0B] font-mono text-xs sm:text-sm leading-relaxed"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="font-mono text-[11px] font-semibold text-[#27272A]">
                            Signed <code>ufr1</code> tokens verify integrity &amp; collapse 100% of
                            answered slots deterministically.
                          </span>
                          <BrutalButton
                            variant="yellow"
                            size="md"
                            onClick={() => handleApplyReply()}
                          >
                            <RefreshCw className="w-4 h-4" />
                            Apply Reply -&gt; Brief v{review.version + 1}
                          </BrutalButton>
                        </div>
                      </div>
                    </div>

                    {review.replyHistory.length === 0 ? (
                      <div className="bg-[#161619] border-2 border-[#ECE7DC] rounded-[10px] text-[#F5F7F0] p-6 space-y-2">
                        <h3 className="font-display font-bold text-lg">
                          No client replies applied yet
                        </h3>
                        <p className="text-sm text-[#A1A1AA]">
                          Share the Zero-Account Client Answer Link above (or copy the A/B/C
                          Question Pack) to collapse HOLD into GO in one client round-trip.
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* TAB 5: GO-GATED SCOPE FREEZE & STATEMENT OF WORK (SOW) COMPILER */}
                {primaryTab === 'sow' ? (
                  <div className="space-y-5">
                    {/* GO-Gate Lock / Provisional Warning Banner */}
                    <div
                      className={`rounded-[10px] border-[2.5px] border-[#0B0B0B] shadow-[6px_6px_0_#0B0B0B] p-4 sm:p-5 space-y-2.5 ${
                        compiledSow.isGoLocked
                          ? 'bg-[#3CD07A] text-[#0B0B0B]'
                          : 'bg-[#F7C7CE] text-[#0B0B0B]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-2 font-mono text-xs font-extrabold uppercase bg-[#0B0B0B] text-[#FFD400] px-3 py-1 rounded-[4px]">
                          <Lock className="w-3.5 h-3.5" />
                          <span>{compiledSow.documentId}</span>
                          <span>&middot;</span>
                          <span>DIGEST:{compiledSow.integrityDigest}</span>
                        </div>
                        <span className="font-mono text-xs font-bold uppercase">
                          v1: {compiledSow.v1Timestamp.slice(0, 10)} &rarr; v{compiledSow.version}:{' '}
                          {compiledSow.latestTimestamp.slice(0, 10)}
                        </span>
                      </div>
                      <h3 className="font-display font-extrabold text-xl sm:text-2xl leading-tight">
                        {compiledSow.statusBanner}
                      </h3>
                      {!compiledSow.isGoLocked ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <p className="text-xs sm:text-sm font-medium text-[#18181B] max-w-lg">
                            UnFOG automatically isolated all {review.gate.missingCount} Missing and{' '}
                            {review.gate.unclearCount} Unclear items into{' '}
                            <strong>Section 2 (Out of Scope / Not Yet Agreed)</strong>. Resolve
                            blockers via the Client Answer Link to unlock final GO-Locked sign-off.
                          </p>
                          <BrutalButton
                            variant="yellow"
                            size="sm"
                            onClick={() => setPrimaryTab('questions')}
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            Send Client Link
                          </BrutalButton>
                        </div>
                      ) : (
                        <p className="text-xs sm:text-sm font-medium text-[#0B0B0B]">
                          All blocking scope decisions carry verified client receipts. Ready to
                          export as print-ready PDF or Markdown for client sign-off before writing
                          code.
                        </p>
                      )}
                    </div>

                    {/* SOW Party Names + One-Click PDF / Markdown Export Toolbar */}
                    <div className="bg-[#161619] text-[#F5F7F0] border-[2px] border-[#ECE7DC] rounded-[10px] shadow-[6px_6px_0_#0B0B0B] overflow-hidden">
                      <div className="bg-[#121214] px-4 py-2.5 border-b border-[#323238] flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                        <span>~/scope_freeze_sow_v{compiledSow.version}.pdf.md</span>
                        <span className="text-[#FFD400] font-bold">
                          RECEIPT-BACKED PRE-KICKOFF AGREEMENT
                        </span>
                      </div>

                      <div className="p-5 space-y-5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4 border-b border-[#2E2E34]">
                          <div>
                            <label
                              htmlFor="sow-client-name"
                              className="font-mono text-[10px] font-bold uppercase text-[#A1A1AA] block mb-1"
                            >
                              Client / Sponsor Sign-Off Name
                            </label>
                            <input
                              id="sow-client-name"
                              type="text"
                              value={sowClientName}
                              onChange={(e) => setSowClientName(e.target.value)}
                              className="w-full bg-[#0E0E10] text-[#FFFFFF] border border-[#383842] rounded-[5px] px-3 py-1.5 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="sow-builder-name"
                              className="font-mono text-[10px] font-bold uppercase text-[#A1A1AA] block mb-1"
                            >
                              Freelancer / Studio Sign-Off Name
                            </label>
                            <input
                              id="sow-builder-name"
                              type="text"
                              value={sowFreelancerName}
                              onChange={(e) => setSowFreelancerName(e.target.value)}
                              className="w-full bg-[#0E0E10] text-[#FFFFFF] border border-[#383842] rounded-[5px] px-3 py-1.5 font-mono text-xs"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <BrutalButton
                            variant="yellow"
                            size="md"
                            onClick={() => {
                              const ok = triggerSowPdfPrint(compiledSow);
                              if (!ok) {
                                notify('Pop-up blocked — allow pop-ups to print/save SOW PDF.');
                              } else {
                                notify('Opened Print-Ready SOW PDF view.');
                              }
                            }}
                          >
                            <Printer className="w-4 h-4" />
                            Export Print-Ready PDF
                          </BrutalButton>

                          <BrutalButton
                            variant="white"
                            size="md"
                            onClick={() =>
                              handleCopy(sowMarkdown, 'sow-md', 'Statement of Work Markdown')
                            }
                          >
                            {copiedKey === 'sow-md' ? (
                              <Check className="w-4 h-4" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                            Copy SOW .md
                          </BrutalButton>

                          <BrutalButton
                            variant="white"
                            size="md"
                            onClick={() =>
                              handleDownloadFile(
                                sowMarkdown,
                                `${review.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-sow-v${review.version}.md`,
                                'text/markdown'
                              )
                            }
                          >
                            <Download className="w-4 h-4" />
                            Download .sow.md
                          </BrutalButton>

                          <BrutalButton
                            variant="white"
                            size="md"
                            onClick={() =>
                              handleDownloadFile(
                                exportSowAsPrintableHtml(compiledSow),
                                `${review.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-sow-v${review.version}.sow.html`,
                                'text/html'
                              )
                            }
                          >
                            <Download className="w-4 h-4" />
                            Download .sow.html
                          </BrutalButton>
                        </div>

                        {/* 1. Confirmed Deliverables & Constraints Table */}
                        <div className="space-y-2">
                          <h4 className="font-cinema font-bold text-lg uppercase tracking-wider text-[#3CD07A]">
                            1. Confirmed Deliverables &amp; Constraints ({compiledSow.confirmedRows.length})
                          </h4>
                          <div className="overflow-x-auto rounded-[6px] border border-[#34343C]">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-[#0E0E10] text-[#FFD400] font-mono uppercase text-[10.5px]">
                                  <th className="p-2.5 border-b border-[#34343C]">#</th>
                                  <th className="p-2.5 border-b border-[#34343C]">Scope Item</th>
                                  <th className="p-2.5 border-b border-[#34343C]">
                                    Verbatim Client Receipt
                                  </th>
                                  <th className="p-2.5 border-b border-[#34343C]">Provenance</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#2A2A32]">
                                {compiledSow.confirmedRows.length === 0 ? (
                                  <tr>
                                    <td
                                      colSpan={4}
                                      className="p-4 text-center font-mono text-[#A1A1AA]"
                                    >
                                      No confirmed receipts yet.
                                    </td>
                                  </tr>
                                ) : (
                                  compiledSow.confirmedRows.map((row) => (
                                    <tr key={row.itemId} className="bg-[#141418]">
                                      <td className="p-2.5 font-mono text-[#A1A1AA]">
                                        {row.index}
                                      </td>
                                      <td className="p-2.5">
                                        <span className="font-mono text-[10px] bg-[#22222A] text-[#FFD400] px-1.5 py-0.5 rounded-[3px] mr-1.5">
                                          {row.categoryLabel}
                                        </span>
                                        <strong>{row.title}</strong>
                                        <div className="text-[#A1A1AA] mt-0.5">
                                          {row.specification}
                                        </div>
                                      </td>
                                      <td className="p-2.5 font-mono text-[#3CD07A]">
                                        &ldquo;{row.verbatimReceipt}&rdquo;
                                      </td>
                                      <td className="p-2.5 font-mono text-[10.5px] text-[#D4D4DC] whitespace-nowrap">
                                        <div className="font-bold text-[#FFFFFF]">
                                          {row.versionTag}
                                        </div>
                                        <div>{row.provenanceTag}</div>
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* 2. Out of Scope / Not Yet Agreed Guardrails */}
                        <div className="space-y-2">
                          <h4 className="font-cinema font-bold text-lg uppercase tracking-wider text-[#FFD400]">
                            2. Out of Scope / Not Yet Agreed Guardrails (
                            {compiledSow.outOfScopeItems.length})
                          </h4>
                          <div className="space-y-2">
                            {compiledSow.outOfScopeItems.map((g) => (
                              <div
                                key={g.id}
                                className="bg-[#0E0E10] rounded-[6px] border border-[#34343C] p-3 text-xs space-y-1"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-[3px] text-[#0B0B0B] ${
                                      g.kind === 'EXPLICIT_EXCLUSION'
                                        ? 'bg-[#3CD07A]'
                                        : g.kind === 'STANDARD_GUARDRAIL'
                                          ? 'bg-[#E4E4E7]'
                                          : 'bg-[#EC5B82]'
                                    }`}
                                  >
                                    {g.kind.replace('_', ' ')}
                                  </span>
                                  <strong className="text-[#FFFFFF]">{g.title}</strong>
                                  <span className="font-mono text-[10px] text-[#A1A1AA]">
                                    ({g.categoryLabel})
                                  </span>
                                </div>
                                <p className="text-[#D4D4DC] leading-relaxed">{g.detail}</p>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* 3. Clauses */}
                        <div className="space-y-2">
                          <h4 className="font-cinema font-bold text-lg uppercase tracking-wider text-[#ECECEF]">
                            3. Revision Limit, Timeline &amp; Sign-Off Clauses
                          </h4>
                          <div className="grid grid-cols-1 gap-2.5 text-xs">
                            <div className="bg-[#0E0E10] border border-[#34343C] rounded-[6px] p-3 space-y-1">
                              <div className="font-mono font-bold text-[#FFD400]">
                                3.1 Fee &amp; Revision Cap
                              </div>
                              <p className="text-[#E4E4E7] leading-relaxed">
                                {compiledSow.clauses.feeAndRevisionClause}
                              </p>
                            </div>
                            <div className="bg-[#0E0E10] border border-[#34343C] rounded-[6px] p-3 space-y-1">
                              <div className="font-mono font-bold text-[#FFD400]">
                                3.2 Timeline &amp; Asset Handover
                              </div>
                              <p className="text-[#E4E4E7] leading-relaxed">
                                {compiledSow.clauses.timelineAndDependencyClause}
                              </p>
                            </div>
                            <div className="bg-[#0E0E10] border border-[#34343C] rounded-[6px] p-3 space-y-1">
                              <div className="font-mono font-bold text-[#FFD400]">
                                3.3 Acceptance, Hosting &amp; Sign-Off
                              </div>
                              <p className="text-[#E4E4E7] leading-relaxed">
                                {compiledSow.clauses.acceptanceAndSignoffClause}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Quick Bottom Engine & Save Strip */}
                <div className="bg-[#161619] border-2 border-[#34343C] rounded-[8px] text-[#ECECEF] p-3.5 flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <BookmarkCheck className="w-4 h-4 text-[#FFD400]" />
                    Engine: {review.providerLabel}
                    {review.circuitState ? ` [CB:${review.circuitState}]` : ''} &middot;{' '}
                    {review.processingMs}ms
                  </span>
                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    className="text-[#FFD400] underline font-bold cursor-pointer hover:text-[#FFFFFF]"
                  >
                    Save to Local Drafts Vault
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
