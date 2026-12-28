import { VAGUE_LEXICON } from './lexicon';
import { stripPromptInjectionClauses } from './scanner';
import type { ProjectPack, RawExtractedItem, ScanResult } from './types';

function splitClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?।;\n])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function findMatchingClause(clauses: string[], regex: RegExp): string | null {
  for (const clause of clauses) {
    regex.lastIndex = 0;
    if (regex.test(clause)) {
      return clause;
    }
  }
  return null;
}

function extractRegexSnippet(text: string, regex: RegExp): string | null {
  regex.lastIndex = 0;
  const match = regex.exec(text);
  return match ? match[0].trim() : null;
}

const HI_PRE = '(?<=^|[\\s,.;:!?()"\'“”‘’/|\\-।])';
const HI_POST = '(?=$|[\\s,.;:!?()"\'“”‘’/|\\-।])';

/**
 * Deterministic in-browser Rules Extractor (English + Roman Hinglish + Devanagari Hindi + Multi-Turn Contradictions).
 * Produces strict RawExtractedItem[] with exact verbatim substrings from `text`.
 * Every item still passes through the Receipt Verifier before entering the brief.
 */
export function extractWithRules(
  text: string,
  scan: ScanResult,
  pack: ProjectPack = 'website'
): RawExtractedItem[] {
  const items: RawExtractedItem[] = [];
  // Extract over client message bodies (free of WhatsApp/email header timestamps & prompt-injection lines),
  // while every snippet remains an exact substring of `text` (`scan.maskedText`).
  const activeCorpus = stripPromptInjectionClauses(scan.thread?.clientCorpusText || text);
  const clauses = splitClauses(activeCorpus);
  let seq = 0;
  const nextId = (prefix: string) => `rule-${prefix}-${++seq}`;

  const contradictedSlots = new Set(
    (scan.contradictions ?? []).map((c) => c.slotId).filter(Boolean) as string[]
  );
  const contradictedCategories = new Set((scan.contradictions ?? []).map((c) => c.category));

  // 1. Project / Domain Context (English + Roman Hinglish + Devanagari Hindi)
  const contextRegex =
    /(?:(?:website|site|web\s*app|mobile\s*app|app|landing\s*page|portfolio|store|shop|logo|brand\s*identity|redesign|copy)\s+(?:for|of)\s+[^.!?\n,।;]{2,60}|for\s+(?:my|our)\s+[^.!?\n,।;]{2,45}|[^.!?\n,।;]{2,50}\s+ke\s+liye|(?:मेरी|हमारे|एक)?\s*[^.!?\n,।;]{2,45}\s+के\s+लिए(?:\s+(?:वेबसाइट|ऐप|पोर्टफोलियो|स्टोर))?)/iu;
  const contextMatch = extractRegexSnippet(activeCorpus, contextRegex);
  if (contextMatch) {
    const cleanSubject = contextMatch
      .replace(/\b(modern|simple|basic|premium|clean|fast|asap)\s+/gi, '')
      .replace(/(?:थोड़ा\s+मॉडर्न|सिंपल\s+सा|जल्दी)\s+/gu, '')
      .trim();
    const quoteInSource = text.toLowerCase().includes(cleanSubject.toLowerCase())
      ? extractRegexSnippet(
          text,
          new RegExp(cleanSubject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
        )
      : extractRegexSnippet(
          text,
          new RegExp(contextMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
        );

    if (quoteInSource) {
      items.push({
        id: nextId('ctx'),
        label: 'CONFIRMED',
        category: 'deliverables',
        title: 'Project Type & Subject',
        summary: `Project scope centers on: ${quoteInSource}.`,
        quote: quoteInSource,
        blocking: false,
        source: 'rule',
      });
    }
  }

  // 2. Explicit Pages / Deliverables List (skip single-sided CONFIRMED if pages_scope is contradicted!)
  if (!contradictedSlots.has('pages_scope')) {
    const pageListRegex =
      /(?:(?:home|menu|contact|about(?:\s+us)?|pricing|services|courses|results|gallery|portfolio|blog|faq|testimonials|shop|store|cart|checkout|catalog(?:ue)?|products|booking|dashboard|admin(?:\s+panel|\s+dashboard)?|login|signup|careers|team|landing\s+page)(?:\s*(?:,|\/|\+|&|\band\b|\baur\b)\s*(?:home|menu|contact|about(?:\s+us)?|pricing|services|courses|results|gallery|portfolio|blog|faq|testimonials|shop|store|cart|checkout|catalog(?:ue)?|products|booking|dashboard|admin(?:\s+panel|\s+dashboard)?|login|signup|careers|team|landing\s+page))+(?:\s*(?:pages?|screens?|sections?))?)/i;
    const hiPageToken =
      '(?:होम|मेनू|मेन्यू|संपर्क|कॉन्टैक्ट|कांटेक्ट|अबाउट|कोर्सेज|कोर्स|रिजल्ट्स|रिजल्ट|गैलरी|सर्विसेज|सेवाएं|प्राइसिंग|ब्लॉग|लॉगिन|डैशबोर्ड|एडमिन\\s+पैनल)';
    const hiPageListRegex = new RegExp(
      `${HI_PRE}${hiPageToken}(?:\\s*(?:,|/|\\+|&|और|तथा|व)\\s*${hiPageToken})+(?:\\s*(?:पेज|स्क्रीन))?${HI_POST}`,
      'u'
    );

    const pageListQuote =
      extractRegexSnippet(activeCorpus, pageListRegex) ??
      extractRegexSnippet(activeCorpus, hiPageListRegex);

    if (pageListQuote) {
      items.push({
        id: nextId('pages'),
        label: 'CONFIRMED',
        category: 'deliverables',
        slotId: 'pages_scope',
        title: 'Explicit Pages / Screens Named',
        summary: `Client explicitly requested: ${pageListQuote}.`,
        quote: pageListQuote,
        blocking: false,
        source: 'rule',
      });
    } else if (scan.detectedPages.length >= 2) {
      const pageClause = findMatchingClause(
        clauses,
        /\b(home|menu|contact|about|pricing|services|courses|results|gallery|portfolio|blog|dashboard|landing\s+page|checkout|shop)\b|(?:होम|मेनू|संपर्क|कॉन्टैक्ट|अबाउट|कोर्सेज|गैलरी|सर्विसेज|प्राइसिंग|ब्लॉग|डैशबोर्ड)/iu
      );
      if (pageClause) {
        items.push({
          id: nextId('pages'),
          label: 'CONFIRMED',
          category: 'deliverables',
          slotId: 'pages_scope',
          title: 'Pages / Sections Mentioned',
          summary: `Requested sections include: ${scan.detectedPages.join(', ')}.`,
          quote: pageClause,
          blocking: false,
          source: 'rule',
        });
      }
    } else {
      const countQuote = extractRegexSnippet(
        activeCorpus,
        /(?:\b(?:\d+[- ]?(?:page|pages|screen|screens|section|sections)|single[- ]?(?:page|landing\s+page)|one[- ]?page(?:r)?)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])(?:[0-9०-९]+\s*(?:पेज|स्क्रीन)|एक\s+पेज|सिंगल\s+लैंडिंग\s+पेज|सिंगल\s+पेज)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu
      );
      if (countQuote) {
        items.push({
          id: nextId('pagecount'),
          label: 'CONFIRMED',
          category: 'deliverables',
          slotId: 'pages_scope',
          title: 'Deliverable Count Stated',
          summary: `Deliverable footprint specified as "${countQuote}".`,
          quote: countQuote,
          blocking: false,
          source: 'rule',
        });
      }
    }
  }

  // 3. Explicit Features (English + Hinglish + Devanagari Hindi)
  const featureChecks: {
    title: string;
    isCommerceSensitive?: boolean;
    regex: RegExp;
    summaryFn: (q: string) => string;
  }[] = [
    {
      title: 'WhatsApp Integration',
      regex:
        /(?:whatsapp\s+(?:button|chat|link|integration|order(?:ing)?)\b(?:\s+dal\s+dena)?|click[- ]to[- ]whatsapp|(?:व्हाट्सएप|व्हाट्सऐप)\s*(?:बटन|चैट|लिंक))/iu,
      summaryFn: (q) => `Include WhatsApp interaction (${q}).`,
    },
    {
      title: 'Contact / Inquiry Form',
      regex:
        /(?:\b(?:contact|inquiry|enquiry|lead|quote)\s+forms?(?:\s+(?:to|sending\s+to)\s+[a-z0-9\s._@-]{2,30})?|(?:कॉन्टैक्ट|संपर्क|इंक्वायरी)\s*फॉर्म)/iu,
      summaryFn: (q) => `Include form functionality: ${q}.`,
    },
    {
      title: 'No Online Ordering / Display Only',
      isCommerceSensitive: true,
      regex:
        /(?:\b(?:no\s+(?:online\s+)?order(?:ing)?|no\s+payments?|no\s+login|display\s+only|static\s+(?:site|pages?)\s+only)\b|ऑनलाइन\s+ऑर्डर\s+नहीं|पेमेंट\s+नहीं|सिर्फ\s+जानकारी)/iu,
      summaryFn: (q) => `Explicit scope boundary: ${q}.`,
    },
    {
      title: 'Online Ordering / E-commerce',
      isCommerceSensitive: true,
      regex:
        /(?:\b(?:online\s+order(?:ing)?|shopping\s+cart|checkout\s+flow|add\s+to\s+cart|e-?commerce(?:\s+store)?)\b|ऑनलाइन\s+ऑर्डर|शॉपिंग\s+कार्ट)/iu,
      summaryFn: (q) => `Requires ordering / commerce flow: ${q}.`,
    },
    {
      title: 'Payment Integration',
      isCommerceSensitive: true,
      regex:
        /(?:\b(?:razorpay|stripe|paypal|upi\s+payments?|payment\s+gateway|online\s+payments?)\b|पेमेंट\s+गेटवे|ऑनलाइन\s+पेमेंट|यूपीआई\s+पेमेंट)/iu,
      summaryFn: (q) => `Payment integration requested: ${q}.`,
    },
    {
      title: 'User Authentication / Login',
      regex:
        /(?:\b(?:user\s+login|login\s+(?:and\s+signup|system|flow)?|sign[- ]?up|authentication|member\s+portal)\b|यूज़र\s+लॉगिन|लॉगिन\s+सिस्टम)/iu,
      summaryFn: (q) => `Authentication required: ${q}.`,
    },
    {
      title: 'Booking / Calendar Flow',
      regex:
        /(?:\b(?:calendar\s+booking|appointment\s+booking|slot\s+booking|booking\s+(?:system|flow|app|calendar))\b|अपॉइंटमेंट\s+बुकिंग|स्लॉट\s+बुकिंग|बुकिंग\s+सिस्टम)/iu,
      summaryFn: (q) => `Booking workflow requested: ${q}.`,
    },
    {
      title: 'Admin Dashboard / CMS',
      regex:
        /(?:\b(?:admin\s+(?:panel|dashboard)|cms|self[- ]editable|edit\s+(?:menu|content|posts)\s+myself)\b|एडमिन\s+पैनल|एडमिन\s+डैशबोर्ड)/iu,
      summaryFn: (q) => `Admin / content management required: ${q}.`,
    },
    {
      title: 'Maps / Analytics / SEO',
      regex:
        /(?:\b(?:google\s+maps?(?:\s+embed)?|google\s+analytics|basic\s+seo|seo\s+setup)\b|गूगल\s+मैप्स?(?:\s+लोकेशन)?|बेसिक\s+एसईओ)/iu,
      summaryFn: (q) => `Supporting feature requested: ${q}.`,
    },
  ];

  let featureSlotCovered = false;
  for (const fc of featureChecks) {
    if (fc.isCommerceSensitive && contradictedSlots.has('core_features')) {
      continue;
    }
    const q = extractRegexSnippet(activeCorpus, fc.regex);
    if (q) {
      if (
        fc.title === 'Online Ordering / E-commerce' &&
        /(?:\bno\s+(?:online\s+)?order|ऑनलाइन\s+ऑर्डर\s+नहीं)/iu.test(activeCorpus)
      ) {
        continue;
      }
      if (fc.title === 'User Authentication / Login' && /\bno\s+login\b/i.test(activeCorpus)) {
        continue;
      }
      items.push({
        id: nextId('feat'),
        label: 'CONFIRMED',
        category: 'features',
        slotId: !featureSlotCovered && !contradictedSlots.has('core_features') ? 'core_features' : undefined,
        title: fc.title,
        summary: fc.summaryFn(q),
        quote: q,
        blocking: false,
        source: 'rule',
      });
      if (!contradictedSlots.has('core_features')) {
        featureSlotCovered = true;
      }
    }
  }

  // 4. Content & Media Supply (Photos, Text, Copy, Logo — EN + Hinglish + Devanagari Hindi)
  const photoSupplyRegex =
    /(?:i['’]?ll\s+(?:send|share|provide)\s+(?:the\s+)?(?:all\s+)?(?:photos?|images?|pictures?|assets?|logo|content|copy|text|menu\s+text)[^.!?\n।]*|i\s+will\s+(?:send|share|provide)\s+(?:the\s+)?(?:all\s+)?(?:photos?|images?|logo|content|copy|text)[^.!?\n।]*|we\s+(?:have|will\s+provide)\s+(?:the\s+)?(?:photos?|logo|copy|text|content)[^.!?\n।]*|(?:photos?|images?|content|text|logo)\s+(?:main|hum|i)\s+(?:bhej|de)\s+(?:dunga|dungi|denge)[^.!?\n।]*|client\s+(?:provides?|supplies?|will\s+send)\s+[^.!?\n।]+|(?:सारा\s+)?(?:फोटो|फ़ोटो|इमेज|लोगो|टेक्स्ट|कंटेंट|कॉपी)[^.!?\n।]{0,35}(?:मैं|हम)\s+(?:भेज\s+(?:दूंगा|दूंगी|देंगे)|देंगे|प्रोवाइड\s+करेंगे))/iu;
  const contentQuote = extractRegexSnippet(activeCorpus, photoSupplyRegex);
  if (contentQuote) {
    const coversText =
      /\b(text|copy|content|write|menu\s+text|copywriting)\b|(?:टेक्स्ट|कंटेंट|कॉपी|लिखित)/iu.test(
        contentQuote
      );
    const coversPhotos =
      /\b(photos?|images?|pictures?|logo|assets?)\b|(?:फोटो|फ़ोटो|इमेज|लोगो)/iu.test(contentQuote);
    items.push({
      id: nextId('content'),
      label: 'CONFIRMED',
      category: 'content',
      slotId: coversText ? 'content_supply' : undefined,
      title:
        coversText && coversPhotos
          ? 'Client Supplies Copy & Visuals'
          : coversText
            ? 'Client Supplies Written Copy'
            : 'Client Supplies Photos / Media (Text Copy Still Unconfirmed)',
      summary: coversText
        ? `Client confirmed content supply: "${contentQuote}".`
        : `Client confirmed supplying photos/assets ("${contentQuote}"), but who writes the page text is still unconfirmed.`,
      quote: contentQuote,
      blocking: false,
      source: 'rule',
    });
  }

  const builderWritesRegex =
    /(?:\b(?:you\s+(?:can\s+)?write\s+(?:the\s+)?(?:copy|text|content)|need\s+copywriting\s+from\s+you|please\s+write\s+(?:the\s+)?(?:copy|text|content))\b|(?:टेक्स्ट|कंटेंट|कॉपी)\s+आप\s+लिख\s+(?:देना|दें))/iu;
  const builderWritesQuote = extractRegexSnippet(activeCorpus, builderWritesRegex);
  if (builderWritesQuote) {
    items.push({
      id: nextId('copy'),
      label: 'CONFIRMED',
      category: 'content',
      slotId: 'content_supply',
      title: 'Builder Responsible for Copywriting',
      summary: `Copywriting explicitly assigned to builder ("${builderWritesQuote}").`,
      quote: builderWritesQuote,
      blocking: false,
      source: 'rule',
    });
  }

  // 5. Concrete Visual / Design References
  const designRefRegex =
    /(?:brand\s+(?:colors?|colours?|guidelines?|kit)[^.!?\n,।;]*|ब्रांड\s+कलर[^.!?\n,।;]*|#[0-9a-f]{3,6}\b[^.!?\n,।;]*|figma\s+(?:file|link|design)[^.!?\n,।;]*|reference\s+(?:site|link|url)s?\s*[:=-]?\s*[^\s,!?\n।]+|like\s+(?:https?:\/\/)?[a-z0-9-]+\.[a-z]{2,}[^.!?\n,।;]*|(?:minimal|editorial|dark|warm|playful)\s+(?:style|theme|palette|look)\s+(?:with|using)\s+[^.!?\n,।;]+)/iu;
  const designRefQuote = extractRegexSnippet(activeCorpus, designRefRegex);
  if (designRefQuote) {
    items.push({
      id: nextId('design'),
      label: 'CONFIRMED',
      category: 'design',
      slotId: 'visual_direction',
      title: 'Visual Direction / Brand Reference',
      summary: `Concrete design input provided: "${designRefQuote}".`,
      quote: designRefQuote,
      blocking: false,
      source: 'rule',
    });
  }

  // 6. Concrete Timeline / Calendar Date (skip if contradicted!)
  if (scan.detectedDates.length > 0 && !contradictedSlots.has('target_date')) {
    const dateQuote = scan.detectedDates[0];
    items.push({
      id: nextId('date'),
      label: 'CONFIRMED',
      category: 'timeline',
      slotId: 'target_date',
      title: 'Target Deadline Stated',
      summary: `Concrete timeline mentioned: "${dateQuote}".`,
      quote: dateQuote,
      blocking: false,
      source: 'rule',
    });
  }

  // 7. Concrete Budget & Revisions (skip single-sided budget CONFIRMED if budget contradicted!)
  const revisionsQuote = extractRegexSnippet(
    activeCorpus,
    /(?:\b(?:\d+|one|two|three)\s+(?:rounds?\s+of\s+)?(?:revisions?|edits?|changes?|iterations?)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])(?:[0-9०-९]+|एक|दो|तीन)\s*(?:राउंड\s*)?(?:रिवीजन|बदलाव)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu
  );
  if (scan.detectedBudgets.length > 0 && !contradictedSlots.has('budget_revisions')) {
    const budgetQuote = scan.detectedBudgets[0];
    items.push({
      id: nextId('budget'),
      label: 'CONFIRMED',
      category: 'budget',
      slotId: 'budget_revisions',
      title: 'Budget Stated',
      summary: `Budget specified as "${budgetQuote}"${revisionsQuote ? ` with "${revisionsQuote}"` : ''}.`,
      quote: budgetQuote,
      blocking: false,
      source: 'rule',
    });
  }
  if (revisionsQuote) {
    items.push({
      id: nextId('rev'),
      label: 'CONFIRMED',
      category: 'budget',
      title: 'Revision Limit Stated',
      summary: `Revision scope explicitly mentioned: "${revisionsQuote}".`,
      quote: revisionsQuote,
      blocking: false,
      source: 'rule',
    });
  }

  // 8. Sign-off / Responsibilities
  const signoffRegex =
    /(?:(?:i|founder|owner|ceo|cto|manager|director|team\s+lead|[A-Z][a-z]+)\s+will\s+(?:approve|sign\s*off|review)(?:\s+within\s+[^.!?\n,।;]+)?|final\s+(?:approval|sign[- ]?off)\s+(?:by|from)\s+[^.!?\n,।;]+|फाइनल\s+(?:अप्रूवल|मंजूरी)\s+[^.!?\n,।;]{2,35}|(?:मालिक|फाउंडर|डायरेक्टर|मैं)\s+(?:फाइनल\s+)?अप्रूव\s+(?:करेंगे|करूंगा|करूंगी))/iu;
  const signoffQuote = extractRegexSnippet(activeCorpus, signoffRegex);
  if (signoffQuote) {
    items.push({
      id: nextId('signoff'),
      label: 'CONFIRMED',
      category: 'responsibilities',
      slotId: 'signoff_owner',
      title: 'Sign-off Owner Named',
      summary: `Final approval responsibility confirmed: "${signoffQuote}".`,
      quote: signoffQuote,
      blocking: false,
      source: 'rule',
    });
  }

  // 9. Domain, Hosting & Launch
  const hostingRegex =
    /(?:(?:already\s+)?(?:have|own)\s+(?:a\s+)?domain(?:\s+on\s+[a-z0-9.-]+)?|(?:host|deploy|hosting)\s+(?:on|via|with)\s+(?:vercel|netlify|cloudflare|aws|hostinger|godaddy|namecheap|cpanel|firebase|render|fly\.io|github\s+pages)[^.!?\n,।;]*|(?:godaddy|namecheap|vercel|netlify|hostinger|cloudflare)\b[^.!?\n,।;]*|need\s+domain\s+and\s+hosting|डोमेन\s+हमारे\s+पास\s+है[^.!?\n,।;]*)/iu;
  const hostingQuote = extractRegexSnippet(activeCorpus, hostingRegex);
  if (hostingQuote) {
    items.push({
      id: nextId('launch'),
      label: 'CONFIRMED',
      category: 'launch',
      slotId: 'domain_hosting',
      title: 'Domain / Hosting Plan Stated',
      summary: `Deployment / domain info provided: "${hostingQuote}".`,
      quote: hostingQuote,
      blocking: false,
      source: 'rule',
    });
  }

  // 10. Explicit Tech / Platform Constraints (skip if contradicted!)
  if (!contradictedCategories.has('constraints')) {
    const constraintRegex =
      /\b(?:react|next\.?js|wordpress|shopify|webflow|wix|flutter|react\s+native|ios\s+and\s+android|android\s+only|mobile[- ]first|wcag|hindi\s+and\s+english|bilingual|figma)\b|(?:हिंदी\s+और\s+अंग्रेजी|सिर्फ\s+एंड्रॉइड)/iu;
    const constraintQuote = extractRegexSnippet(activeCorpus, constraintRegex);
    if (constraintQuote && pack !== 'design') {
      items.push({
        id: nextId('constraint'),
        label: 'CONFIRMED',
        category: 'constraints',
        title: 'Platform / Technical Preference',
        summary: `Client specified constraint or tool: "${constraintQuote}".`,
        quote: constraintQuote,
        blocking: false,
        source: 'rule',
      });
    }
  }

  // 11. Emit Cross-Message Contradictions as Blocking UNCLEAR Findings with Both Competing Quotes Cited!
  for (const contra of scan.contradictions ?? []) {
    items.push({
      id: contra.id,
      label: 'UNCLEAR',
      category: contra.category,
      slotId: contra.slotId,
      title: `Contradiction: ${contra.topic}`,
      summary: contra.summary,
      quote: contra.secondQuote,
      competingQuote: contra.firstQuote,
      isContradiction: true,
      blocking: true,
      source: 'rule',
    });
  }

  // 12. Flag all Vague / Foggy Phrases as UNCLEAR (English + Roman Hinglish + Devanagari Hindi)
  const seenTerms = new Set<string>();
  for (const vm of scan.vagueMatches) {
    const key = `${vm.category}:${vm.matchedText.toLowerCase()}`;
    if (seenTerms.has(key)) continue;
    seenTerms.add(key);

    const lexEntry = VAGUE_LEXICON.find((e) => e.term === vm.term);
    const alreadyHasDate =
      vm.category === 'timeline' &&
      scan.detectedDates.length > 0 &&
      !contradictedSlots.has('target_date');
    const alreadyHasBudget =
      vm.category === 'budget' &&
      scan.detectedBudgets.length > 0 &&
      !contradictedSlots.has('budget_revisions');

    const langTag =
      vm.lang === 'hindi'
        ? 'Hindi (Devanagari)'
        : vm.lang === 'hinglish'
          ? 'Hinglish'
          : 'Scope';

    items.push({
      id: nextId('vague'),
      label: 'UNCLEAR',
      category: vm.category,
      title: `Foggy ${langTag} Term: "${vm.matchedText}"`,
      summary: vm.whyFoggy,
      quote: vm.matchedText,
      vagueTerm: vm.term,
      blocking: alreadyHasDate || alreadyHasBudget ? false : (lexEntry?.blocking ?? false),
      source: 'rule',
    });
  }

  return items;
}
