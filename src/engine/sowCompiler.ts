import { computeStatelessSignature } from './shareLink';
import { CATEGORY_META, type BriefReview } from './types';

export interface SowOptions {
  freelancerName?: string;
  clientName?: string;
}

export interface SowConfirmedRow {
  index: number;
  itemId: string;
  categoryLabel: string;
  title: string;
  specification: string;
  verbatimReceipt: string;
  versionTag: string;
  provenanceTag: string;
  verifiedTimestamp: string;
}

export interface SowGuardrailItem {
  id: string;
  kind: 'MISSING' | 'UNCLEAR' | 'CONTRADICTION' | 'EXPLICIT_EXCLUSION' | 'STANDARD_GUARDRAIL';
  blocking: boolean;
  categoryLabel: string;
  title: string;
  detail: string;
  quote?: string | null;
  competingQuote?: string | null;
}

export interface SowClauses {
  budgetReceipt: string | null;
  revisionReceipt: string | null;
  timelineReceipt: string | null;
  signoffReceipt: string | null;
  hostingReceipt: string | null;
  feeAndRevisionClause: string;
  timelineAndDependencyClause: string;
  acceptanceAndSignoffClause: string;
}

export interface CompiledSow {
  documentId: string;
  integrityDigest: string;
  title: string;
  pack: string;
  version: number;
  isGoLocked: boolean;
  gateStatus: 'GO' | 'HOLD';
  blockingCount: number;
  statusBanner: string;
  freelancerName: string;
  clientName: string;
  v1Timestamp: string;
  latestTimestamp: string;
  confirmedRows: SowConfirmedRow[];
  outOfScopeItems: SowGuardrailItem[];
  clauses: SowClauses;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function resolveVersionTimestamp(review: BriefReview, originVersion: number): string {
  if (originVersion <= 1) return review.createdAt;
  const matchingDiff = review.replyHistory.find((d) => d.toVersion === originVersion);
  return matchingDiff?.appliedAt ?? review.updatedAt;
}

/**
 * Stage 5 (Round 3 — Improvement 3): Deterministic GO-Gated Scope Freeze & SOW Compiler.
 * Transforms a verified `BriefReview` into a client-ready Statement of Work package:
 *   1. Confirmed Deliverables & Constraints table backed 100% by verbatim receipts & v1/v2 timestamps
 *   2. Explicit "Out of Scope / Not Yet Agreed" guardrails from all remaining MISSING/UNCLEAR items
 *   3. Deterministic Revision Limit, Timeline & Sign-Off clauses
 *   4. One-click Print-Ready PDF (HTML5 A4/Letter) + Markdown export
 */
export function compileScopeFreezeSow(
  review: BriefReview,
  options: SowOptions = {}
): CompiledSow {
  const freelancerName = options.freelancerName?.trim() || 'Freelancer / Studio (Builder)';
  const clientName = options.clientName?.trim() || 'Client / Project Sponsor';
  const isGoLocked = review.gate.status === 'GO';

  // Sort confirmed items in canonical category order; strictly require a verbatim receipt!
  const confirmedItems = [...review.items]
    .filter((i) => i.label === 'CONFIRMED' && Boolean(i.replyQuote || i.quote))
    .sort((a, b) => CATEGORY_META[a.category].order - CATEGORY_META[b.category].order);

  const confirmedRows: SowConfirmedRow[] = confirmedItems.map((item, idx) => {
    const receipt = (item.replyQuote || item.quote || '').trim();
    const ts = resolveVersionTimestamp(review, item.originVersion);
    const matchingDiff = review.replyHistory.find((d) => d.toVersion === item.originVersion);
    const versionTag =
      item.fromReply || item.originVersion >= 2
        ? `v${item.originVersion} Reply${matchingDiff?.viaSignedLink ? ' (Signed Link)' : ''}`
        : 'v1 Intake';
    const provenanceTag = item.fromReply
      ? matchingDiff?.viaSignedLink
        ? 'Signed Client Receipt'
        : `Reply Loop v${item.originVersion}`
      : item.provenance?.label ?? 'v1 Source';

    return {
      index: idx + 1,
      itemId: item.id,
      categoryLabel: CATEGORY_META[item.category].shortLabel,
      title: item.title,
      specification: item.summary,
      verbatimReceipt: receipt,
      versionTag,
      provenanceTag,
      verifiedTimestamp: ts,
    };
  });

  // Compile Section 2: Explicit Out of Scope / Not Yet Agreed Guardrails
  const outOfScopeItems: SowGuardrailItem[] = [];

  // 2a. Explicit negative scope boundaries confirmed by client (e.g., "no online ordering")
  for (const item of confirmedItems) {
    const q = (item.replyQuote || item.quote || '').toLowerCase();
    if (
      /\bno\s+(?:online\s+)?order|\bno\s+payments?|\bno\s+login|\bdisplay\s+only|\bstatic\s+(?:site|pages?)\s+only|ऑनलाइन\s+ऑर्डर\s+नहीं|पेमेंट\s+नहीं|सिर्फ\s+जानकारी/iu.test(
        q
      ) ||
      item.title.toLowerCase().includes('no online ordering')
    ) {
      outOfScopeItems.push({
        id: `excl-${item.id}`,
        kind: 'EXPLICIT_EXCLUSION',
        blocking: false,
        categoryLabel: CATEGORY_META[item.category].shortLabel,
        title: `Confirmed Exclusion: ${item.title}`,
        detail: `Explicitly excluded from v${review.version} scope per client receipt.`,
        quote: item.replyQuote || item.quote,
      });
    }
  }

  // 2b. Remaining UNCLEAR / CONTRADICTION items -> "Not Yet Agreed"
  const unclearItems = review.items.filter((i) => i.label === 'UNCLEAR');
  for (const item of unclearItems) {
    outOfScopeItems.push({
      id: `guard-unclear-${item.id}`,
      kind: item.isContradiction ? 'CONTRADICTION' : 'UNCLEAR',
      blocking: item.blocking,
      categoryLabel: CATEGORY_META[item.category].shortLabel,
      title: item.title,
      detail: item.isContradiction
        ? `Conflicting statements not yet reconciled (${item.summary}) — excluded from frozen build commitments until confirmed in writing.`
        : `Not Yet Agreed — foggy/unspecified detail (${item.summary}). Excluded from fixed-price commitment until clarified.`,
      quote: item.quote,
      competingQuote: item.competingQuote,
    });
  }

  // 2c. Remaining MISSING items -> "Out of Scope / Not Included"
  const missingItems = review.items.filter((i) => i.label === 'MISSING');
  for (const item of missingItems) {
    outOfScopeItems.push({
      id: `guard-missing-${item.id}`,
      kind: 'MISSING',
      blocking: item.blocking,
      categoryLabel: CATEGORY_META[item.category].shortLabel,
      title: item.title,
      detail: `Not agreed / no client receipt (${item.summary}) — outside current scope boundary unless added via written Change Order.`,
    });
  }

  // 2d. Standard Scope-Creep Protection Guardrail
  outOfScopeItems.push({
    id: 'guard-standard-change-order',
    kind: 'STANDARD_GUARDRAIL',
    blocking: false,
    categoryLabel: 'Scope Freeze',
    title: 'Unlisted Pages, Integrations & Third-Party Fees',
    detail:
      'Any page, screen, custom backend integration, third-party SaaS subscription, paid font/stock license, or domain/hosting renewal fee not explicitly listed in Section 1 is out of scope and requires a separate written Change Order.',
  });

  // Compile Section 3: Deterministic Clauses from Verified Receipts
  const budgetItem = confirmedItems.find(
    (i) => i.slotId === 'budget_revisions' || (i.category === 'budget' && !/revision/i.test(i.title))
  );
  const revisionItem = confirmedItems.find(
    (i) =>
      i.category === 'budget' &&
      (/revision/i.test(i.title) ||
        /\b\d+\s*revisions?\b|रिवीजन/iu.test(
          `${i.summary} ${i.replyQuote ?? ''} ${i.quote ?? ''}`
        ))
  );
  const timelineItem = confirmedItems.find(
    (i) => i.slotId === 'target_date' || i.category === 'timeline'
  );
  const contentItem = confirmedItems.find((i) => i.category === 'content');
  const signoffItem = confirmedItems.find(
    (i) => i.slotId === 'signoff_owner' || i.category === 'responsibilities'
  );
  const hostingItem = confirmedItems.find(
    (i) => i.slotId === 'domain_hosting' || i.category === 'launch'
  );

  const budgetReceipt = budgetItem ? budgetItem.replyQuote || budgetItem.quote : null;
  const revisionReceipt = revisionItem ? revisionItem.replyQuote || revisionItem.quote : null;
  const timelineReceipt = timelineItem ? timelineItem.replyQuote || timelineItem.quote : null;
  const signoffReceipt = signoffItem ? signoffItem.replyQuote || signoffItem.quote : null;
  const hostingReceipt = hostingItem ? hostingItem.replyQuote || hostingItem.quote : null;

  const feeAndRevisionClause = budgetReceipt
    ? `Agreed Project Fee / Budget Reference: "${budgetReceipt}"${
        revisionReceipt && revisionReceipt !== budgetReceipt
          ? ` · Included Revision Cap: "${revisionReceipt}"`
          : budgetItem?.summary.includes('revision')
            ? ` (${budgetItem.summary})`
            : ' (Standard revision policy: changes beyond confirmed revision rounds or frozen deliverables are billed as a separate Change Order)'
      }. Consolidated feedback per revision round is required before advancing to the next milestone.`
    : 'Project Fee & Included Revision Cap: TO BE CONFIRMED IN WRITING PRIOR TO KICKOFF (No verified budget/revision receipt on file). Additional revision rounds or post-freeze feature additions require a written Change Order.';

  const timelineAndDependencyClause = timelineReceipt
    ? `Target Launch / Delivery Schedule: "${timelineReceipt}". Delivery timeline is contingent upon timely handover of client-owned content/assets${
        contentItem ? ` (verified asset commitment: "${contentItem.replyQuote || contentItem.quote}")` : ''
      } and prompt milestone feedback within 48 hours.`
    : 'Target Launch / Delivery Schedule: TO BE CONFIRMED IN WRITING PRIOR TO KICKOFF (No verified calendar deadline receipt on file). Build clock starts only after scope freeze sign-off and content asset handover.';

  const acceptanceAndSignoffClause = [
    signoffReceipt
      ? `Authorized Sign-Off & Approval Owner: "${signoffReceipt}".`
      : 'Authorized Sign-Off Owner: Client primary contact (to be confirmed in writing if multi-stakeholder review applies).',
    hostingReceipt
      ? `Deployment & Handoff Target: "${hostingReceipt}".`
      : 'Deployment & Handoff Target: To be confirmed prior to final production release.',
    'Project is deemed accepted and complete once all Section 1 Confirmed Deliverables are delivered and verified against this frozen scope.',
  ].join(' ');

  const digestInput = JSON.stringify({
    id: review.id,
    v: review.version,
    gate: review.gate.status,
    rows: confirmedRows.map((r) => [r.title, r.verbatimReceipt, r.versionTag]),
  });
  const integrityDigest = computeStatelessSignature(digestInput, 'unfog-sow-freeze-v1').slice(0, 10);
  const shortId = review.id.replace(/^unfog-/, '').toUpperCase();

  return {
    documentId: `SOW-${shortId}-V${review.version}`,
    integrityDigest,
    title: review.title,
    pack: review.pack,
    version: review.version,
    isGoLocked,
    gateStatus: review.gate.status,
    blockingCount: review.gate.blockingCount,
    statusBanner: isGoLocked
      ? 'GO-LOCKED SCOPE FREEZE — READY FOR PRE-KICKOFF SIGN-OFF'
      : `PROVISIONAL HOLD DRAFT — ${review.gate.blockingCount} BLOCKING ITEM${review.gate.blockingCount === 1 ? '' : 'S'} NOT YET AGREED`,
    freelancerName,
    clientName,
    v1Timestamp: review.createdAt,
    latestTimestamp: review.updatedAt,
    confirmedRows,
    outOfScopeItems,
    clauses: {
      budgetReceipt,
      revisionReceipt,
      timelineReceipt,
      signoffReceipt,
      hostingReceipt,
      feeAndRevisionClause,
      timelineAndDependencyClause,
      acceptanceAndSignoffClause,
    },
  };
}

/**
 * Exports the compiled Scope Freeze & Statement of Work as clean GitHub-Flavored Markdown.
 */
export function exportSowAsMarkdown(sow: CompiledSow): string {
  const lines: string[] = [];

  lines.push(`# ${sow.title} — Scope Freeze & Statement of Work (v${sow.version})`);
  lines.push('');
  lines.push(`- **Document ID:** \`${sow.documentId}\` · **Integrity Digest:** \`${sow.integrityDigest}\``);
  lines.push(`- **Readiness & Freeze Status:** **${sow.statusBanner}**`);
  lines.push(`- **Parties:** **Builder:** ${sow.freelancerName} · **Client:** ${sow.clientName}`);
  lines.push(
    `- **Audit Timestamps:** v1 Intake \`${sow.v1Timestamp}\` · v${sow.version} Freeze \`${sow.latestTimestamp}\``
  );
  lines.push('');

  lines.push('## 1. Confirmed Deliverables & Constraints (Verbatim Receipt-Backed)');
  lines.push('');
  if (sow.confirmedRows.length === 0) {
    lines.push('_No confirmed client receipts yet. Do not begin build until scope items are confirmed._');
  } else {
    lines.push('| # | Category | Confirmed Scope Item | Verbatim Client Receipt | Version & Provenance | Timestamp |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const row of sow.confirmedRows) {
      lines.push(
        `| ${row.index} | ${escapeMdCell(row.categoryLabel)} | **${escapeMdCell(row.title)}** — ${escapeMdCell(row.specification)} | "${escapeMdCell(row.verbatimReceipt)}" | \`${escapeMdCell(row.versionTag)}\` · ${escapeMdCell(row.provenanceTag)} | \`${row.verifiedTimestamp.slice(0, 19)}Z\` |`
      );
    }
  }
  lines.push('');

  lines.push('## 2. Out of Scope / Not Yet Agreed (Anti-Scope-Creep Guardrails)');
  lines.push('');
  for (const g of sow.outOfScopeItems) {
    const tag =
      g.kind === 'EXPLICIT_EXCLUSION'
        ? '[CONFIRMED EXCLUSION]'
        : g.kind === 'CONTRADICTION'
          ? '[CONFLICT — NOT AGREED]'
          : g.kind === 'UNCLEAR'
            ? '[UNCLEAR — NOT YET AGREED]'
            : g.kind === 'MISSING'
              ? '[MISSING — OUT OF SCOPE]'
              : '[SCOPE GUARDRAIL]';
    const quoteNote = g.competingQuote && g.quote
      ? ` _(competing quotes: "${g.competingQuote}" vs "${g.quote}")_`
      : g.quote
        ? ` _(quote: "${g.quote}")_`
        : '';
    lines.push(`- **${tag} ${g.title} (${g.categoryLabel}):** ${g.detail}${quoteNote}`);
  }
  lines.push('');

  lines.push('## 3. Revision Limit, Timeline & Sign-Off Clauses');
  lines.push('');
  lines.push(`### 3.1 Fee & Revision Limit`);
  lines.push(sow.clauses.feeAndRevisionClause);
  lines.push('');
  lines.push(`### 3.2 Schedule & Client Asset Dependencies`);
  lines.push(sow.clauses.timelineAndDependencyClause);
  lines.push('');
  lines.push(`### 3.3 Acceptance, Deployment & Sign-Off`);
  lines.push(sow.clauses.acceptanceAndSignoffClause);
  lines.push('');

  lines.push('## 4. Pre-Kickoff Scope Freeze Sign-Off');
  lines.push('');
  lines.push('| Role | Name | Signature / Approval | Date |');
  lines.push('| :--- | :--- | :--- | :--- |');
  lines.push(`| **Client / Sponsor** | ${escapeMdCell(sow.clientName)} | ________________________ | ____________ |`);
  lines.push(`| **Builder / Studio** | ${escapeMdCell(sow.freelancerName)} | ________________________ | ____________ |`);
  lines.push('');
  lines.push('---');
  lines.push(
    `_Compiled deterministically by UnFOG (NO RECEIPT, NO FACT) · Document \`${sow.documentId}\` · Digest \`${sow.integrityDigest}\`_`
  );

  return lines.join('\n');
}

/**
 * Generates a self-contained, XSS-escaped, print-ready A4/Letter HTML document
 * for native browser Print-to-PDF (`window.print()`) with full Devanagari + ₹ support.
 */
export function exportSowAsPrintableHtml(sow: CompiledSow): string {
  const rowsHtml =
    sow.confirmedRows.length === 0
      ? `<tr><td colspan="5" style="text-align:center;padding:16px;color:#52525b;">No confirmed receipts yet — resolve blocking items before kickoff.</td></tr>`
      : sow.confirmedRows
          .map(
            (r) => `
        <tr>
          <td class="mono center">${r.index}</td>
          <td><span class="pill">${escapeHtml(r.categoryLabel)}</span></td>
          <td><strong>${escapeHtml(r.title)}</strong><div class="sub">${escapeHtml(r.specification)}</div></td>
          <td class="mono quote">&ldquo;${escapeHtml(r.verbatimReceipt)}&rdquo;</td>
          <td class="mono meta">
            <div><strong>${escapeHtml(r.versionTag)}</strong></div>
            <div>${escapeHtml(r.provenanceTag)}</div>
            <div>${escapeHtml(r.verifiedTimestamp.slice(0, 19))}Z</div>
          </td>
        </tr>`
          )
          .join('');

  const guardrailsHtml = sow.outOfScopeItems
    .map((g) => {
      const badgeCls =
        g.kind === 'EXPLICIT_EXCLUSION'
          ? 'badge-excl'
          : g.kind === 'STANDARD_GUARDRAIL'
            ? 'badge-std'
            : 'badge-hold';
      const quoteStr =
        g.competingQuote && g.quote
          ? `<div class="mono sub">Competing receipts: &ldquo;${escapeHtml(g.competingQuote)}&rdquo; vs &ldquo;${escapeHtml(g.quote)}&rdquo;</div>`
          : g.quote
            ? `<div class="mono sub">Receipt: &ldquo;${escapeHtml(g.quote)}&rdquo;</div>`
            : '';
      return `
        <li class="guard-item">
          <div>
            <span class="badge ${badgeCls}">${escapeHtml(g.kind.replace('_', ' '))}</span>
            <strong>${escapeHtml(g.title)}</strong>
            <span class="muted">(${escapeHtml(g.categoryLabel)})</span>
          </div>
          <div class="guard-detail">${escapeHtml(g.detail)}</div>
          ${quoteStr}
        </li>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(sow.title)} — ${escapeHtml(sow.documentId)}</title>
  <style>
    @page { size: A4; margin: 14mm 14mm 16mm 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans Devanagari", sans-serif;
      color: #0b0b0b;
      background: #ffffff;
      margin: 0;
      padding: 24px;
      line-height: 1.45;
      font-size: 12px;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
    .header-box {
      border: 2.5px solid #0b0b0b;
      padding: 16px 18px;
      background: #f5ebdd;
      margin-bottom: 18px;
    }
    .top-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10.5px;
      margin-bottom: 8px;
    }
    h1 {
      margin: 0 0 6px 0;
      font-size: 21px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    h2 {
      font-size: 13.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      background: #0b0b0b;
      color: #ffd400;
      padding: 6px 10px;
      margin: 18px 0 10px 0;
    }
    .status-stamp {
      display: inline-block;
      padding: 4px 10px;
      border: 2px solid #0b0b0b;
      font-weight: 800;
      font-size: 11px;
      background: ${sow.isGoLocked ? '#3cd07a' : '#ffd400'};
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px;
      margin-top: 10px;
      font-size: 11px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
    }
    th, td {
      border: 1.5px solid #0b0b0b;
      padding: 7px 8px;
      vertical-align: top;
      text-align: left;
    }
    th {
      background: #161619;
      color: #ffffff;
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    tr { page-break-inside: avoid; }
    .mono { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10.5px; }
    .center { text-align: center; width: 30px; }
    .quote { background: #f8fafc; font-weight: 600; }
    .sub { color: #3f3f46; font-size: 11px; margin-top: 2px; }
    .meta { font-size: 9.8px; color: #27272a; width: 145px; }
    .pill {
      display: inline-block;
      padding: 2px 6px;
      border: 1px solid #0b0b0b;
      background: #ffd400;
      font-weight: 700;
      font-size: 10px;
    }
    .guard-list { list-style: none; padding: 0; margin: 0; }
    .guard-item {
      border: 1.5px solid #0b0b0b;
      padding: 8px 10px;
      margin-bottom: 7px;
      background: #fffbeb;
      page-break-inside: avoid;
    }
    .guard-detail { margin-top: 3px; color: #18181b; }
    .badge {
      display: inline-block;
      font-family: ui-monospace, monospace;
      font-size: 9.5px;
      font-weight: 700;
      padding: 1px 6px;
      border: 1px solid #0b0b0b;
      margin-right: 6px;
    }
    .badge-hold { background: #f7c7ce; }
    .badge-excl { background: #3cd07a; }
    .badge-std { background: #e4e4e7; }
    .muted { color: #52525b; font-size: 11px; }
    .clause-box {
      border: 1.5px solid #0b0b0b;
      padding: 10px 12px;
      margin-bottom: 8px;
      page-break-inside: avoid;
    }
    .clause-title { font-weight: 800; margin-bottom: 4px; font-size: 12px; }
    .sign-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 16px;
      margin-top: 12px;
      page-break-inside: avoid;
    }
    .sign-card {
      border: 2px solid #0b0b0b;
      padding: 12px 14px;
      background: #fafafa;
    }
    .sign-line {
      border-bottom: 1.5px solid #0b0b0b;
      height: 28px;
      margin: 14px 0 6px 0;
    }
    .print-toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #161619;
      color: #ffffff;
      padding: 10px 16px;
      margin-bottom: 16px;
      border: 2px solid #0b0b0b;
    }
    .print-btn {
      background: #ffd400;
      color: #0b0b0b;
      border: 2px solid #0b0b0b;
      padding: 6px 14px;
      font-weight: 800;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="print-toolbar no-print">
    <span class="mono">UnFOG SOW Print Preview · ${escapeHtml(sow.documentId)}</span>
    <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>

  <div class="header-box">
    <div class="top-bar">
      <span><strong>UNFOG SCOPE FREEZE &amp; STATEMENT OF WORK</strong> · NO RECEIPT, NO FACT</span>
      <span>DOC: <strong>${escapeHtml(sow.documentId)}</strong> · DIGEST: <strong>${escapeHtml(sow.integrityDigest)}</strong></span>
    </div>
    <h1>${escapeHtml(sow.title)} (Brief v${sow.version})</h1>
    <div class="status-stamp">${escapeHtml(sow.statusBanner)}</div>
    <div class="meta-grid">
      <div><strong>Builder / Freelancer:</strong> ${escapeHtml(sow.freelancerName)}</div>
      <div><strong>Client / Sponsor:</strong> ${escapeHtml(sow.clientName)}</div>
      <div class="mono"><strong>v1 Intake:</strong> ${escapeHtml(sow.v1Timestamp.slice(0, 19))}Z</div>
      <div class="mono"><strong>v${sow.version} Freeze:</strong> ${escapeHtml(sow.latestTimestamp.slice(0, 19))}Z</div>
    </div>
  </div>

  <h2>1. Confirmed Deliverables &amp; Constraints (Verbatim Client Receipts)</h2>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Category</th>
        <th>Confirmed Deliverable / Constraint</th>
        <th>Verbatim Client Receipt</th>
        <th>Provenance &amp; Timestamp</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>

  <h2>2. Out of Scope / Not Yet Agreed (Scope-Creep Guardrails)</h2>
  <ul class="guard-list">${guardrailsHtml}</ul>

  <h2>3. Revision Limit, Timeline &amp; Acceptance Clauses</h2>
  <div class="clause-box">
    <div class="clause-title">3.1 Project Fee &amp; Revision Limit</div>
    <div>${escapeHtml(sow.clauses.feeAndRevisionClause)}</div>
  </div>
  <div class="clause-box">
    <div class="clause-title">3.2 Delivery Schedule &amp; Client Asset Dependencies</div>
    <div>${escapeHtml(sow.clauses.timelineAndDependencyClause)}</div>
  </div>
  <div class="clause-box">
    <div class="clause-title">3.3 Final Acceptance, Deployment &amp; Sign-Off</div>
    <div>${escapeHtml(sow.clauses.acceptanceAndSignoffClause)}</div>
  </div>

  <h2>4. Pre-Kickoff Scope Freeze Sign-Off</h2>
  <div class="sign-grid">
    <div class="sign-card">
      <div><strong>CLIENT / PROJECT SPONSOR</strong></div>
      <div>Name: ${escapeHtml(sow.clientName)}</div>
      <div class="sign-line"></div>
      <div class="mono">Signature &amp; Date</div>
    </div>
    <div class="sign-card">
      <div><strong>BUILDER / STUDIO</strong></div>
      <div>Name: ${escapeHtml(sow.freelancerName)}</div>
      <div class="sign-line"></div>
      <div class="mono">Signature &amp; Date</div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Renders the print-ready Statement of Work in an invisible in-page iframe and
 * invokes the browser's native Save-as-PDF / Print dialog directly inside the
 * user gesture (never blocked by popup blockers on desktop or mobile), with
 * `window.open` fallback if iframe printing is restricted.
 */
export function triggerSowPdfPrint(sow: CompiledSow): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const html = exportSowAsPrintableHtml(sow);

  try {
    const existing = document.getElementById('unfog-sow-print-frame');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'unfog-sow-print-frame';
    iframe.title = 'UnFOG Statement of Work Print Frame';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    const frameWin = iframe.contentWindow;
    if (frameDoc && frameWin) {
      frameDoc.open();
      frameDoc.write(html);
      frameDoc.close();

      window.setTimeout(() => {
        try {
          frameWin.focus();
          frameWin.print();
        } finally {
          window.setTimeout(() => {
            iframe.remove();
          }, 2000);
        }
      }, 150);
      return true;
    }
    iframe.remove();
  } catch {
    // Fall through to window.open fallback
  }

  const printWin = window.open('', '_blank', 'width=920,height=860');
  if (!printWin) return false;
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
  printWin.focus();
  window.setTimeout(() => {
    try {
      printWin.print();
    } catch {
      // Toolbar inside preview window also provides a Print button
    }
  }, 240);
  return true;
}
