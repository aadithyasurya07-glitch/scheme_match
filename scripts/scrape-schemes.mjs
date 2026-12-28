import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';

const BASE_URL = 'https://india-schemes.pages.dev';
const ROWS_JSON_URL = `${BASE_URL}/rows.json`;
const REQUEST_TIMEOUT_MS = 12_000;
const CONCURRENCY = 6;
const DEFAULT_LIMIT = 45;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.resolve(__dirname, '..', 'data', 'schemes.json');

// Priority slugs from india-schemes.pages.dev covering the core user profiles
// (TN & Central students, scholars, artisans, farmers, entrepreneurs, health, disability, women).
const PRIORITY_SLUGS = [
  'pudhumai-penn-scheme',
  'cmchis',
  'tncmfp',
  'fesfpc',
  'fesftydpc',
  'msme-stes',
  'stss',
  'pmstn',
  'csss-cus',
  'pmsfss',
  'csspostmsossi',
  'post-st',
  'post-dis',
  'pm-yasasvipmsobcebcdnts',
  'pg-igssgc',
  'sjpfsgc',
  'svsgcfrss',
  'igndps',
  'pm-kisan',
  'pmmy',
  'pmv',
  'pmmvy',
  'nhdpccwms',
];

const RELEVANT_SECTORS = [
  'education',
  'skills',
  'employment',
  'business',
  'entrepreneur',
  'agriculture',
  'rural',
  'health',
  'women',
  'child',
  'social welfare',
  'banking',
  'financial',
];

function parseCliArgs(argv) {
  let limit = DEFAULT_LIMIT;
  let includeAll = false;

  for (const arg of argv) {
    if (arg === '--all') {
      includeAll = true;
    } else if (arg.startsWith('--limit=')) {
      const parsed = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = parsed;
      }
    }
  }

  return { limit, includeAll };
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/\uFEFF/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text, maxLen = 280) {
  const cleaned = cleanText(text);
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 120 ? slice.slice(0, lastSpace) : slice).replace(/[.,;:]+$/, '')}...`;
}

function uniqueStrings(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const cleaned = cleanText(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

async function fetchWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': 'SchemeMatch-Scraper/1.0 (+https://india-schemes.pages.dev/)',
      Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
    },
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res;
}

/**
 * Fetches the scheme index from rows.json, falling back to parsing the
 * server-rendered <table id="tbl"> HTML on the homepage.
 */
async function fetchSchemeIndex() {
  try {
    const res = await fetchWithTimeout(ROWS_JSON_URL, 15_000);
    const data = await res.json();
    if (Array.isArray(data?.rows) && data.rows.length > 0) {
      const records = data.rows.map((row) => ({
        name: cleanText(row[0]),
        acronym: cleanText(row[1]),
        href: cleanText(row[2]),
        slug: cleanText(row[2]).replace(/^\/?scheme\//, '').replace(/^\/+|\/+$/g, ''),
        sector: cleanText(row[3]) || 'General Welfare',
        where: cleanText(row[4]),
        org: cleanText(row[6]),
        score: Number(row[8]) || 0,
        sources: cleanText(row[11]),
        audience: cleanText(row[13]),
        level: cleanText(row[14]),
      }));
      return { source: 'rows.json', records };
    }
  } catch (err) {
    console.warn(`rows.json fetch failed (${err.message}); falling back to homepage HTML.`);
  }

  const res = await fetchWithTimeout(`${BASE_URL}/`, 15_000);
  const html = await res.text();
  const $ = cheerio.load(html);
  const records = [];

  $('#tbl tbody tr').each((_, tr) => {
    const tds = $(tr).find('td');
    const link = tds.eq(0).find('a');
    const href = cleanText(link.attr('href'));
    const slug = href.replace(/^\/?scheme\//, '').replace(/^\/+|\/+$/g, '');
    if (!slug) return;

    const whereText = cleanText(tds.eq(2).clone().children('.sub2').remove().end().text());
    const whereSub = cleanText(tds.eq(2).find('.sub2').text()).toLowerCase();

    records.push({
      name: cleanText(link.text()),
      acronym: cleanText(tds.eq(0).find('.acr').text()),
      href: `scheme/${slug}`,
      slug,
      sector: cleanText(tds.eq(1).text()) || 'General Welfare',
      where: whereText,
      org: cleanText(tds.eq(3).text()),
      score: Number($(tr).attr('data-p')) || 0,
      sources: 'html',
      audience: 'person',
      level: whereSub.includes('central') || whereText.toLowerCase() === 'central' ? 'central' : 'state',
    });
  });

  if (records.length === 0) {
    throw new Error('Could not parse any scheme rows from india-schemes.pages.dev.');
  }

  return { source: 'homepage-html', records };
}

function selectCandidates(records, { limit, includeAll }) {
  const prioritySet = new Set(PRIORITY_SLUGS);
  const bySlug = new Map();
  for (const r of records) {
    if (!r.slug) continue;
    // Prefer myScheme-backed citizen records (which include eligibility, benefits & docs).
    const isMyScheme = r.sources === 'html' || /\bmyscheme\b/i.test(r.sources);
    if (!isMyScheme) continue;
    const isPriority = prioritySet.has(r.slug);
    const isPerson = !r.audience || /person|mixed/i.test(r.audience);
    if (!isPriority && !isPerson) continue;
    // Skip region-specific schemes outside Tamil Nadu / pan-India.
    if (/north eastern region|\bner\b/i.test(r.name)) continue;
    const isTargetRegion =
      r.level === 'central' ||
      /^central$/i.test(r.where) ||
      /^tamil nadu$/i.test(r.where);
    if (!isTargetRegion) continue;
    if (!bySlug.has(r.slug)) {
      bySlug.set(r.slug, r);
    }
  }

  const allCandidates = Array.from(bySlug.values());
  if (includeAll) return allCandidates;

  const selected = [];
  const pickedSlugs = new Set();

  // 1. Always include priority flagship schemes if present in the live index.
  for (const slug of PRIORITY_SLUGS) {
    const match = bySlug.get(slug);
    if (match && !pickedSlugs.has(slug)) {
      selected.push(match);
      pickedSlugs.add(slug);
    }
  }

  // 2. Fill remaining slots with highest-scoring relevant TN & Central schemes.
  const remaining = allCandidates
    .filter((r) => !pickedSlugs.has(r.slug))
    .filter((r) => {
      const sectorLower = r.sector.toLowerCase();
      return RELEVANT_SECTORS.some((kw) => sectorLower.includes(kw));
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aTN = /^tamil nadu$/i.test(a.where) ? 1 : 0;
      const bTN = /^tamil nadu$/i.test(b.where) ? 1 : 0;
      if (bTN !== aTN) return bTN - aTN;
      return a.name.localeCompare(b.name);
    });

  // Balance Tamil Nadu and Central additions so neither crowds out the other.
  const tnPool = remaining.filter((r) => /^tamil nadu$/i.test(r.where));
  const centralPool = remaining.filter((r) => !/^tamil nadu$/i.test(r.where));
  let i = 0;
  let j = 0;

  while (selected.length < limit && (i < tnPool.length || j < centralPool.length)) {
    if (i < tnPool.length) {
      selected.push(tnPool[i++]);
    }
    if (selected.length < limit && j < centralPool.length) {
      selected.push(centralPool[j++]);
    }
  }

  return selected.slice(0, limit);
}

function getSectionElement($, headingText) {
  const target = headingText.toLowerCase();
  return $('section.sec').filter((_, el) => {
    return cleanText($(el).find('h2').first().text()).toLowerCase() === target;
  }).first();
}

function extractListOrText($, section) {
  if (!section || section.length === 0) return [];
  const items = [];
  section.find('.prose li').each((_, li) => {
    const text = cleanText($(li).text());
    if (text) items.push(text);
  });
  if (items.length > 0) return uniqueStrings(items);

  section.find('.prose p').each((_, p) => {
    const text = cleanText($(p).text());
    if (text) items.push(text);
  });
  return uniqueStrings(items);
}

function extractDocuments($, section) {
  if (!section || section.length === 0) return [];
  const liItems = [];
  section.find('.prose li').each((_, li) => {
    const text = cleanText($(li).text()).replace(/[.;]+$/, '');
    if (text && text.length > 1) liItems.push(text);
  });
  if (liItems.length > 0) return uniqueStrings(liItems).slice(0, 10);

  const paragraphs = [];
  section.find('.prose p').each((_, p) => {
    const text = cleanText($(p).text());
    if (!text) return;
    if (/^the following documents/i.test(text)) return;
    if (/^_.*_$/.test(text)) return;
    // Split labelled document lists such as "a. FRESH: 12th Mark Sheet, Family Income Certificate"
    const cleaned = text.replace(/^[a-z]\.\s*[A-Z\s]+:\s*/i, '');
    const parts = cleaned.split(/,\s+(?=[A-Z0-9])/);
    for (const part of parts) {
      const doc = cleanText(part).replace(/[.;_]+$/, '');
      if (doc && doc.length > 2 && doc.length < 140) {
        paragraphs.push(doc);
      }
    }
  });

  return uniqueStrings(paragraphs).slice(0, 10);
}

function extractApplicationUrl($, detailUrl, proseBlob) {
  // 1. Check .warnbox for explicit application-field URL (even if missing scheme prefix).
  let warnUrl = '';
  $('.warnbox').each((_, box) => {
    const text = cleanText($(box).text()).toLowerCase();
    if (text.includes('application field')) {
      const code = cleanText($(box).find('code').first().text());
      if (code && /\./.test(code)) {
        warnUrl = code.replace(/[\s,.)]+$/, '');
      }
    }
  });
  if (warnUrl) {
    return /^https?:\/\//i.test(warnUrl) ? warnUrl : `https://${warnUrl}`;
  }

  // 2. Check for external official links inside main content (excluding GitHub / register self links).
  const candidateLinks = [];
  $('main a[href]').each((_, a) => {
    const href = cleanText($(a).attr('href'));
    if (!/^https?:\/\//i.test(href)) return;
    if (/github\.com|india-schemes\.pages\.dev/i.test(href)) return;
    candidateLinks.push(href);
  });
  if (candidateLinks.length > 0) return candidateLinks[0];

  // 3. Check plain government/portal URLs mentioned in scheme prose.
  const urlMatch = proseBlob.match(
    /(?:https?:\/\/[^\s,);"'<>]+|(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:gov|nic)\.in[^\s,);"'<>]*)/i
  );
  if (urlMatch) {
    const raw = urlMatch[0].replace(/[.,;)]+$/, '');
    return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  }

  // 4. Fallback to the verified register page URL.
  return detailUrl;
}

function inferGender(name, text) {
  const titleLower = name.toLowerCase();
  const bodyLower = text.toLowerCase();

  // Strong title-level gender restriction signals
  const titleFemale =
    /\b(single girl child|girl child|girl students?|girls?|working women|women|woman|mahila|matru vandana|widow|pudhumai penn|pregnant|lactating)\b/.test(
      titleLower
    );
  const titleMale = /\b(tamizh pudhalvan|boys only|for boys|male students?)\b/.test(titleLower);

  // Explicit mandatory gender restriction phrases in eligibility rules
  const explicitFemale =
    /\b(applicant|beneficiary|candidate|student)\s+(?:must|should|shall)\s+be\s+(?:a\s+)?(?:female|woman|girl|widow|pregnant|lactating)|\bonly\s+(?:for\s+)?(?:female|women|girl)\b|\bpregnant\s+women\s+and\s+lactating\s+mothers\b|\bsingle girl child\b/.test(
      bodyLower
    );
  const explicitMale =
    /\b(applicant|beneficiary|candidate|student)\s+(?:must|should|shall)\s+be\s+(?:a\s+)?(?:male|boy)|\bonly\s+(?:for\s+)?(?:male|boys)\b/.test(
      bodyLower
    );

  if ((titleFemale || explicitFemale) && !titleMale && !explicitMale) return 'Female';
  if ((titleMale || explicitMale) && !titleFemale && !explicitFemale) return 'Male';
  return 'All';
}

function inferStateRestriction(record, jsonLd, name, eligibilityText) {
  if (/north eastern region/i.test(name)) return 'North Eastern Region';
  const area = cleanText(jsonLd?.areaServed?.name || record.where);
  if (/^tamil nadu$/i.test(area) || /resident of tamil nadu|residing in.*tamil nadu/i.test(eligibilityText)) {
    return 'Tamil Nadu';
  }
  if (/^india$|^central$|^nationwide$/i.test(area) || record.level === 'central') {
    return 'Central / All India';
  }
  return area || 'Central / All India';
}

function inferRole(name, sector, whatThisIs, eligibilityText) {
  const titleLower = name.toLowerCase();
  const sectorLower = sector.toLowerCase();
  const primaryText = `${name} ${whatThisIs}`.toLowerCase();
  // Strip "non-farm" so Mudra/MSME schemes aren't misclassified as Farmer.
  const sanitizedPrimary = primaryText.replace(/\bnon[- ]farm\b/g, '');
  const sanitizedTitle = titleLower.replace(/\bnon[- ]farm\b/g, '');
  const roles = [];

  if (/\b(ph\.?d|doctoral|fellowship|research scholar|post[- ]?graduate)\b/.test(titleLower)) {
    roles.push('Post-Graduate Research Scholar');
  } else if (/\b(master'?s|pg degree|m\.phil|ph\.?d)\b/.test(sanitizedPrimary) && /education/.test(sectorLower)) {
    roles.push('Post-Graduate Research Scholar');
  }

  if (
    /\b(scholarship|post[- ]?matric|college|university|diploma|polytechnic|higher education|students?|tuition)\b/.test(
      titleLower
    )
  ) {
    roles.push('College Student');
  }

  if (
    /\b(artisan|craftsperson|weaver|handloom|vishwakarma|traditional trade|carpenter|blacksmith|potter)\b/.test(
      sanitizedPrimary
    )
  ) {
    roles.push('Artisan / Craftsperson');
  }

  if (
    /\b(farmer|farmers|kisan|landholding|cultivable land|fisherm[ae]n|fisherwomen|aquaculture|livestock|dairy|agri[- ]?clinic|agri[- ]?business)\b/.test(
      sanitizedTitle
    ) ||
    (/\b(agriculture|rural)\b/.test(sectorLower) &&
      /\b(landholding|cultivable land|farmer'?s? famil|kisan|crop)\b/.test(
        `${sanitizedPrimary} ${eligibilityText.toLowerCase()}`
      ))
  ) {
    roles.push('Farmer');
  }

  if (
    /\b(micro[- ]?enterprise|entrepreneur|mudra|msme|business loan|self[- ]?employment|capital investment|agri[- ]?business)\b/.test(
      sanitizedPrimary
    )
  ) {
    roles.push('Micro-Entrepreneur');
  }

  if (/\b(pregnant|lactating|matru vandana|maternity)\b/.test(sanitizedPrimary)) {
    roles.push('Pregnant Woman / Lactating Mother');
  }

  if (/\b(?:disabilit\w*|differently[- ]abled|specially[- ]abled|divyang\w*)\b/.test(titleLower)) {
    roles.push('Person with Disability');
  }

  if (roles.length === 0) {
    if (/health|hospital|insurance/.test(`${titleLower} ${sectorLower}`)) return 'All Eligible Citizens';
    if (/working women|two wheeler/.test(titleLower)) return 'Working Women';
    if (/skill|training|employment/.test(`${titleLower} ${sectorLower}`)) return 'Youth / Job Seeker';
    return 'All Eligible Citizens';
  }

  return uniqueStrings(roles).slice(0, 3).join(' / ');
}

function inferIncomeCap(text) {
  const clean = cleanText(text);
  const sentences = clean.split(/(?<=[.!?])\s+/);

  for (const s of sentences) {
    if (/(income|ceiling|below poverty line|bpl|tax payer|income tax)/i.test(s)) {
      const hasAmount =
        /(?:₹|rs\.?|inr)\s?[\d,]+(?:\s?(?:lakh|lac|crore)s?|\/-)?|\b\d+(?:\.\d+)?\s?(?:lakh|lac)s?\b/i.test(
          s
        );
      if (hasAmount || /below poverty line|\bbpl\b|income tax payer/i.test(s)) {
        return truncate(s, 180);
      }
    }
  }

  return 'No explicit income cap stated';
}

function inferTargetGroup(record, jsonLd, eligibilityText, gender, role) {
  const desc = cleanText(jsonLd?.description || '');
  const parts = [];
  if (gender === 'Female') parts.push('Female');
  if (gender === 'Male') parts.push('Male');
  parts.push(role);

  const qualifierMatch = `${eligibilityText} ${desc}`.match(
    /\b(SC\/ST\/OBC|Scheduled Caste|Scheduled Tribe|OBC|EBC|DNT|Minority|Single Girl Child|BPL|Government School|Disabled|80%|landholding farmer)/i
  );
  if (qualifierMatch) {
    parts.push(qualifierMatch[0]);
  }

  return uniqueStrings(parts).join(' - ') || record.sector;
}

function inferConditionToCheck(eligibilityItems, exclusions, incomeCap) {
  const joined = `${eligibilityItems.join(' ')} ${exclusions.join(' ')}`.toLowerCase();

  if (/government schools?.*6th to 12th|6th to 12th.*government school|govt school/.test(joined)) {
    return 'Did you study Classes 6 to 12 in a Tamil Nadu Government school?';
  }
  if (/single girl child/.test(joined)) {
    return 'Do you hold a certified Single Girl Child affidavit/declaration?';
  }
  if (/80th percentile|80%/.test(joined)) {
    return 'Did you score above the 80th percentile in your Class 12 board exam?';
  }
  if (/first graduate/.test(joined)) {
    return 'Are you the first graduate in your family (with a First Graduate certificate)?';
  }
  if (/udid|80%.*disabilit|disabilit.*40%|benchmark disabilit/.test(joined)) {
    return 'Do you have a valid Disability Certificate / UDID card?';
  }
  if (/landholding|cultivable land/.test(joined)) {
    return 'Does your family hold cultivable agricultural land in your name?';
  }
  if (/traditional|18 trades|vishwakarma|artisan|weaver/.test(joined)) {
    return 'Are you actively engaged in an eligible traditional artisan or craft trade?';
  }
  if (/scheduled caste|scheduled tribe|obc|ebc|minority|caste certificate|community/.test(joined)) {
    return 'Do you have a valid Community / Caste Certificate for the eligible category?';
  }
  if (incomeCap !== 'No explicit income cap stated') {
    return `Do you have a valid Income Certificate meeting the criteria (${truncate(incomeCap, 90)})?`;
  }
  if (eligibilityItems.length > 0) {
    return `Verify eligibility: ${truncate(eligibilityItems[0], 140)}`;
  }
  return 'Confirm all official residency and category prerequisites on the portal.';
}

function buildOfficialAction(applicationUrl, detailUrl, acronym) {
  const label = acronym ? ` (${acronym})` : '';
  if (applicationUrl && applicationUrl !== detailUrl) {
    return `Apply online at ${applicationUrl}. Full verified record${label}: ${detailUrl}`;
  }
  return `Review official guidelines and application steps at ${detailUrl}${label ? ` — ${acronym}` : ''}`;
}

async function scrapeSchemeDetail(record) {
  const detailUrl = `${BASE_URL}/scheme/${record.slug}`;
  const res = await fetchWithTimeout(detailUrl, REQUEST_TIMEOUT_MS);
  const html = await res.text();
  const $ = cheerio.load(html);

  // Parse JSON-LD GovernmentService metadata if present.
  let jsonLd = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).text());
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      const service = entries.find((item) => item?.['@type'] === 'GovernmentService');
      if (service) jsonLd = service;
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  const acronym = cleanText($('h1').first().text()) || record.acronym;
  const fullName =
    cleanText($('.shead .full').first().text()) ||
    cleanText(jsonLd?.name) ||
    record.name;

  // Include recognizable human-readable alias in scheme_name when missing from the formal title.
  const isUsefulAlias =
    acronym &&
    acronym.length <= 22 &&
    !acronym.includes(':') &&
    !fullName.toLowerCase().includes(acronym.toLowerCase()) &&
    (/[ -]/.test(acronym) || /^pm[-a-z]*$/i.test(acronym));
  const schemeName = isUsefulAlias ? `${fullName} (${acronym})` : fullName;

  const category =
    cleanText(jsonLd?.serviceType) ||
    record.sector ||
    'General Welfare';

  const whatThisIs = extractListOrText($, getSectionElement($, 'What this is')).join(' ');
  const inDetail = extractListOrText($, getSectionElement($, 'In detail')).join(' ');
  const eligibilityItems = extractListOrText($, getSectionElement($, 'Who qualifies'));
  const benefitItems = extractListOrText($, getSectionElement($, 'What you get'));
  const exclusions = extractListOrText($, getSectionElement($, 'Who is excluded'));
  const documents = extractDocuments($, getSectionElement($, 'Documents required'));

  const eligibilityText = eligibilityItems.join(' ');
  const benefitText = benefitItems.join(' ');
  const combinedForRules = `${whatThisIs} ${eligibilityText}`;

  const gender = inferGender(fullName, combinedForRules);
  const stateRestriction = inferStateRestriction(record, jsonLd, fullName, eligibilityText);
  const role = inferRole(fullName, category, whatThisIs, eligibilityText);
  const incomeCap = inferIncomeCap(`${eligibilityText} ${exclusions.join(' ')}`);
  const targetGroup = inferTargetGroup(record, jsonLd, eligibilityText, gender, role);
  const conditionToCheck = inferConditionToCheck(eligibilityItems, exclusions, incomeCap);

  const summary = benefitText || whatThisIs || inDetail || cleanText(jsonLd?.description);
  const whyEligible = truncate(
    summary ? `${whatThisIs ? `${truncate(whatThisIs, 130)} ` : ''}Benefits: ${summary}` : fullName,
    340
  );

  const applicationUrl = extractApplicationUrl(
    $,
    detailUrl,
    `${whatThisIs} ${inDetail} ${eligibilityText} ${benefitText}`
  );

  const normalized = {
    scheme_name: schemeName,
    category,
    target_group: targetGroup,
    eligibility: {
      gender,
      state_restriction: stateRestriction,
      role,
      income_cap: incomeCap,
    },
    why_eligible: whyEligible,
    condition_to_check: conditionToCheck,
    documents_needed:
      documents.length > 0
        ? documents
        : ['Aadhaar Card', 'Bank Account Details', 'Proof of Eligibility (check official portal)'],
    official_action: buildOfficialAction(applicationUrl, detailUrl, acronym),
  };

  return normalized;
}

async function runWithConcurrency(items, worker, concurrency = CONCURRENCY) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function lane() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      try {
        results[idx] = { ok: true, value: await worker(items[idx], idx) };
      } catch (err) {
        results[idx] = { ok: false, error: err, item: items[idx] };
      }
    }
  }

  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, () => lane());
  await Promise.all(lanes);
  return results;
}

function isValidScheme(entry) {
  return (
    entry &&
    typeof entry.scheme_name === 'string' &&
    entry.scheme_name.trim().length > 0 &&
    typeof entry.category === 'string' &&
    typeof entry.target_group === 'string' &&
    entry.eligibility &&
    typeof entry.eligibility.gender === 'string' &&
    typeof entry.eligibility.state_restriction === 'string' &&
    typeof entry.eligibility.role === 'string' &&
    typeof entry.eligibility.income_cap === 'string' &&
    typeof entry.why_eligible === 'string' &&
    typeof entry.condition_to_check === 'string' &&
    Array.isArray(entry.documents_needed) &&
    typeof entry.official_action === 'string'
  );
}

async function saveSchemesAtomically(schemes) {
  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  const tempPath = `${OUTPUT_PATH}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(schemes, null, 2)}\n`, 'utf8');
  await rename(tempPath, OUTPUT_PATH);
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  console.log(`Scraping scheme index from ${BASE_URL}/ ...`);

  const { source, records } = await fetchSchemeIndex();
  console.log(`Loaded ${records.length} index records via ${source}.`);

  const candidates = selectCandidates(records, args);
  console.log(`Selected ${candidates.length} candidate schemes for detail scraping...`);

  const outcomes = await runWithConcurrency(candidates, scrapeSchemeDetail, CONCURRENCY);
  const normalized = [];
  const failed = [];

  for (const outcome of outcomes) {
    if (outcome.ok && isValidScheme(outcome.value)) {
      normalized.push(outcome.value);
    } else if (!outcome.ok) {
      failed.push(`${outcome.item?.slug}: ${outcome.error?.message}`);
    }
  }

  if (normalized.length === 0) {
    let existingCount = 0;
    try {
      const existing = JSON.parse(await readFile(OUTPUT_PATH, 'utf8'));
      existingCount = Array.isArray(existing) ? existing.length : 0;
    } catch {
      existingCount = 0;
    }
    throw new Error(
      `Zero schemes scraped from ${BASE_URL}. Preserved existing snapshot (${existingCount} schemes).`
    );
  }

  await saveSchemesAtomically(normalized);
  console.log(`Saved ${normalized.length} normalized schemes to ${OUTPUT_PATH}`);
  if (failed.length > 0) {
    console.warn(`Skipped ${failed.length} failed detail page(s):`, failed.slice(0, 5));
  }
}

main().catch((err) => {
  console.error('Scrape failed:', err.message);
  process.exitCode = 1;
});
