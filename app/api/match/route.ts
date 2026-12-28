import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import * as cheerio from 'cheerio';
import { NextResponse } from 'next/server';
import fallbackSchemesData from '@/data/schemes.json';

export interface NormalizedScheme {
  scheme_name: string;
  category: string;
  target_group: string;
  eligibility: {
    gender: string;
    state_restriction: string;
    role: string;
    income_cap: string;
  };
  why_eligible: string;
  condition_to_check: string;
  documents_needed: string[];
  official_action: string;
}

const BASE_URL = 'https://india-schemes.pages.dev';
const ROWS_JSON_URL = `${BASE_URL}/rows.json`;
const SNAPSHOT_PATH = path.join(process.cwd(), 'data', 'schemes.json');
const LIVE_FETCH_TIMEOUT_MS = 3_500;
const DETAIL_TIMEOUT_MS = 2_500;
const CACHE_TTL_MS = 30 * 60 * 1_000; // 30 minutes for live data
const SNAPSHOT_RETRY_MS = 60 * 1_000; // 1 minute cooldown after a failed live fetch
const MAX_LIVE_ENRICH = 3;

interface CachedDataset {
  schemes: NormalizedScheme[];
  source: 'live' | 'snapshot';
  fetchedAt: number;
}

let cachedDataset: CachedDataset | null = null;

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/\uFEFF/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNormalizedScheme(value: unknown): value is NormalizedScheme {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<NormalizedScheme>;
  return (
    typeof s.scheme_name === 'string' &&
    typeof s.category === 'string' &&
    typeof s.target_group === 'string' &&
    typeof s.eligibility === 'object' &&
    s.eligibility !== null &&
    typeof s.eligibility.gender === 'string' &&
    typeof s.eligibility.state_restriction === 'string' &&
    typeof s.eligibility.role === 'string' &&
    typeof s.eligibility.income_cap === 'string' &&
    typeof s.why_eligible === 'string' &&
    typeof s.condition_to_check === 'string' &&
    Array.isArray(s.documents_needed) &&
    typeof s.official_action === 'string'
  );
}

/**
 * Reads the latest saved data/schemes.json snapshot from disk so updates from
 * `npm run scrape` take effect immediately, falling back to the bundled import.
 */
async function loadSnapshotSchemes(): Promise<NormalizedScheme[]> {
  try {
    const raw = await readFile(SNAPSHOT_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter(isNormalizedScheme);
      if (valid.length > 0) return valid;
    }
  } catch (err) {
    console.warn('Could not read data/schemes.json from disk; using bundled snapshot.', err);
  }

  const bundled = Array.isArray(fallbackSchemesData)
    ? (fallbackSchemesData as unknown[]).filter(isNormalizedScheme)
    : [];
  return bundled;
}

function roleKeywords(role: string): string[] {
  const r = role.toLowerCase();
  if (r.includes('farmer')) return ['farmer', 'kisan', 'agricultur', 'crop'];
  if (r.includes('artisan')) return ['artisan', 'craft', 'weaver', 'vishwakarma', 'handloom'];
  if (r.includes('entrepreneur')) return ['mudra', 'msme', 'business', 'enterprise', 'self-employment'];
  if (r.includes('research') || r.includes('post-graduate')) {
    return ['fellowship', 'research', 'post graduate', 'post-graduate', 'ph.d'];
  }
  return ['scholarship', 'student', 'education', 'college', 'skill'];
}

async function fetchLiveEnrichedSchemes(
  snapshot: NormalizedScheme[],
  state: string,
  role: string
): Promise<NormalizedScheme[] | null> {
  const res = await fetch(ROWS_JSON_URL, {
    signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`Live index returned HTTP ${res.status}`);
  }

  const payload = (await res.json()) as { rows?: unknown[][] };
  if (!Array.isArray(payload?.rows) || payload.rows.length === 0) {
    throw new Error('Live index returned empty rows');
  }

  const existingNames = new Set(snapshot.map((s) => s.scheme_name.toLowerCase()));
  const existingUrls = new Set(snapshot.map((s) => s.official_action.toLowerCase()));
  const keywords = roleKeywords(role);
  const wantTN = state === 'Tamil Nadu';

  // Identify up to MAX_LIVE_ENRICH newly listed high-score myScheme entries matching the user.
  const candidates = payload.rows
    .map((row) => ({
      name: cleanText(row[0]),
      href: cleanText(row[2]),
      slug: cleanText(row[2]).replace(/^\/?scheme\//, '').replace(/^\/+|\/+$/g, ''),
      sector: cleanText(row[3]) || 'General Welfare',
      where: cleanText(row[4]),
      score: Number(row[8]) || 0,
      sources: cleanText(row[11]),
      audience: cleanText(row[13]),
      level: cleanText(row[14]),
    }))
    .filter((r) => {
      if (!r.slug || !/\bmyscheme\b/i.test(r.sources)) return false;
      if (r.audience && !/person|mixed/i.test(r.audience)) return false;
      const inState =
        r.level === 'central' ||
        /^central$/i.test(r.where) ||
        (wantTN && /^tamil nadu$/i.test(r.where));
      if (!inState) return false;
      if (existingNames.has(r.name.toLowerCase())) return false;
      if (Array.from(existingUrls).some((u) => u.includes(`/scheme/${r.slug}`))) return false;
      const hay = `${r.name} ${r.sector}`.toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_LIVE_ENRICH);

  const enriched: NormalizedScheme[] = [];
  for (const item of candidates) {
    const detailUrl = `${BASE_URL}/scheme/${item.slug}`;
    try {
      const detailRes = await fetch(detailUrl, {
        signal: AbortSignal.timeout(DETAIL_TIMEOUT_MS),
        headers: { Accept: 'text/html' },
      });
      if (!detailRes.ok) continue;

      const $ = cheerio.load(await detailRes.text());
      const sectionText = (heading: string) => {
        const sec = $('section.sec')
          .filter((_, el) => cleanText($(el).find('h2').first().text()).toLowerCase() === heading)
          .first();
        const lis = sec
          .find('.prose li')
          .map((_, li) => cleanText($(li).text()))
          .get()
          .filter(Boolean);
        return lis.length > 0 ? lis : [cleanText(sec.find('.prose').text())].filter(Boolean);
      };

      const what = sectionText('what this is').join(' ');
      const benefits = sectionText('what you get').join(' ');
      const docs = sectionText('documents required').slice(0, 8);
      const qualifies = sectionText('who qualifies').join(' ');
      const lower = `${item.name} ${what} ${qualifies}`.toLowerCase();

      enriched.push({
        scheme_name: cleanText($('.shead .full').first().text()) || item.name,
        category: item.sector,
        target_group: role || item.sector,
        eligibility: {
          gender:
            /\b(female|girl|women|mother|widow)\b/.test(lower) && !/\bmale and female\b/.test(lower)
              ? 'Female'
              : 'All',
          state_restriction: /^tamil nadu$/i.test(item.where) ? 'Tamil Nadu' : 'Central / All India',
          role: role || 'All Eligible Citizens',
          income_cap: /(?:₹|rs\.?)\s?[\d,]+|\blakh\b/i.test(qualifies)
            ? qualifies.slice(0, 140)
            : 'Check official guidelines',
        },
        why_eligible: cleanText(benefits || what || item.name).slice(0, 300),
        condition_to_check: qualifies
          ? `Verify eligibility: ${qualifies.slice(0, 140)}`
          : 'Confirm official criteria on the scheme portal.',
        documents_needed:
          docs.length > 0 ? docs : ['Aadhaar Card', 'Bank Account Details', 'Eligibility Proof'],
        official_action: `Review official details at ${detailUrl}`,
      });
    } catch {
      // Skip individual timed-out detail pages cleanly
    }
  }

  return [...snapshot, ...enriched];
}

async function getSchemesDataset(
  state: string,
  role: string
): Promise<{ schemes: NormalizedScheme[]; source: 'live' | 'snapshot' }> {
  const snapshot = await loadSnapshotSchemes();
  const now = Date.now();

  if (cachedDataset) {
    const ttl = cachedDataset.source === 'live' ? CACHE_TTL_MS : SNAPSHOT_RETRY_MS;
    if (now - cachedDataset.fetchedAt < ttl) {
      return {
        schemes: cachedDataset.source === 'live' ? cachedDataset.schemes : snapshot,
        source: cachedDataset.source,
      };
    }
  }

  try {
    const liveSchemes = await fetchLiveEnrichedSchemes(snapshot, state, role);
    if (liveSchemes && liveSchemes.length > 0) {
      cachedDataset = {
        schemes: liveSchemes,
        source: 'live',
        fetchedAt: now,
      };
      return { schemes: liveSchemes, source: 'live' };
    }
  } catch (err) {
    console.warn(
      'External fetch from india-schemes.pages.dev failed or timed out; falling back to data/schemes.json snapshot.',
      err instanceof Error ? err.message : err
    );
  }

  cachedDataset = {
    schemes: snapshot,
    source: 'snapshot',
    fetchedAt: now,
  };
  return { schemes: snapshot, source: 'snapshot' };
}

interface MatchReference {
  scheme_name: string;
  fit_level: 'HIGH' | 'CHECK_CONDITION';
}

interface RawMatchItem {
  scheme_name?: unknown;
  fit_level?: unknown;
  why_eligible?: unknown;
  condition_to_check?: unknown;
  documents_needed?: unknown;
  official_action?: unknown;
}

export async function POST(req: Request) {
  try {
    const {
      age,
      state,
      gender = 'Female',
      role,
      income,
      toggles = [],
      language: rawLanguage = 'English',
      existing_matches: rawExistingMatches,
    } = await req.json();

    const language: 'English' | 'Tamil' | 'Hindi' =
      rawLanguage === 'Tamil' || rawLanguage === 'Hindi' ? rawLanguage : 'English';

    const existingMatches: MatchReference[] = Array.isArray(rawExistingMatches)
      ? rawExistingMatches
          .filter(
            (m): m is MatchReference =>
              Boolean(m) &&
              typeof m.scheme_name === 'string' &&
              m.scheme_name.trim().length > 0 &&
              (m.fit_level === 'HIGH' || m.fit_level === 'CHECK_CONDITION')
          )
          .map((m) => ({
            scheme_name: m.scheme_name.trim(),
            fit_level: m.fit_level,
          }))
      : [];

    const { schemes, source } = await getSchemesDataset(String(state ?? ''), String(role ?? ''));

    // When switching languages on existing results, narrow the dataset to the exact
    // matched schemes in their exact order so count, order, and fit_level never drift.
    const schemeByName = new Map(schemes.map((s) => [s.scheme_name.toLowerCase(), s]));
    const lockedDataset =
      existingMatches.length > 0
        ? existingMatches
            .map((ref) => schemeByName.get(ref.scheme_name.toLowerCase()))
            .filter((s): s is NormalizedScheme => Boolean(s))
        : [];
    const promptDataset = lockedDataset.length > 0 ? lockedDataset : schemes;

    const deterministicLockBlock =
      existingMatches.length > 0
        ? `
7. DETERMINISTIC LANGUAGE-SWITCH LOCK (HIGHEST PRIORITY):
   - You are re-generating prose for an ALREADY evaluated result set in ${language}.
   - Return EXACTLY ${existingMatches.length} items in "matches", in this EXACT order, with identical "scheme_name" and "fit_level":
${existingMatches.map((m, i) => `     ${i + 1}. "${m.scheme_name}" (fit_level: "${m.fit_level}")`).join('\n')}
   - Do NOT add, drop, reorder, or change the fit_level of any scheme.
   - Keep the exact same number and order of items inside "documents_needed" for each scheme so document checklist checkboxes stay aligned.
   - Translate ONLY the natural-language prose fields ("why_eligible", "condition_to_check", "documents_needed", "official_action", and "missing_info_note").
`
        : `
7. DETERMINISTIC ORDERING:
   - Order "matches" consistently with all "HIGH" matches first, followed by "CHECK_CONDITION" matches, preserving the dataset order for ties.
`;

    const systemInstruction = `
You are an expert Indian Government Scheme Matcher.
Evaluate the user's profile strictly against the provided normalized SCHEME DATASET.

USER PROFILE:
- Age: ${age}
- State: ${state}
- Gender: ${gender}
- Role/Occupation: ${role}
- Annual Family Income: ${income}
- Selected Background, Talents & Aspirations: ${Array.isArray(toggles) && toggles.length > 0 ? toggles.join(', ') : 'None'}
- Target Response Language: ${language}

DATASET SCHEMA PER ENTRY:
- "scheme_name": Official scheme name
- "category": Welfare sector
- "target_group": Primary beneficiary group
- "eligibility": { "gender", "state_restriction", "role", "income_cap" }
- "why_eligible": Scheme purpose and benefits summary
- "condition_to_check": Key prerequisite to confirm
- "documents_needed": Required documents list
- "official_action": Official portal and register link

STRICT EVALUATION RULES:

1. STATE FILTERING:
   - Check each scheme's "eligibility.state_restriction".
   - If User State is "Other State", NEVER match schemes restricted to "Tamil Nadu". Only match "Central / All India" schemes.
   - If User State is "Tamil Nadu", evaluate both "Tamil Nadu" and "Central / All India" schemes.

2. GENDER RESTRICTION:
   - Respect "eligibility.gender" strictly. If it is "Female" and User Gender is "Male", DO NOT match it. If it is "Male" and User Gender is "Female", DO NOT match it.

3. ROLE & OCCUPATION ALIGNMENT:
   - Compare User Role against "eligibility.role" and "target_group".
   - Role "Farmer" -> Match farming, agricultural, or general low-income welfare schemes. Do NOT match student-only scholarships.
   - Role "Micro-Entrepreneur" -> Match business loans, credit, MSME, or self-employment schemes.
   - Role "Artisan / Craftsperson" -> Match traditional artisan, handloom, weaver, or craft support schemes.
   - Role "Post-Graduate Research Scholar" -> Match fellowships, doctoral/PG scholarships, and higher-education schemes.
   - Role "College Student" -> Match undergraduate/diploma/post-matric scholarships, tuition concessions, and skill training schemes.

4. INCOME CAP CHECK:
   - Compare User Annual Family Income against "eligibility.income_cap".
   - If user income is "Above 5 Lakhs", DO NOT assign "HIGH" fit_level to schemes with strict lower income ceilings (e.g. <= ₹1.2L, <= ₹2.5L, <= ₹4.5L, or BPL-only).

5. FIT LEVEL DETERMINATION:
   - "HIGH": All mandatory criteria (State, Gender, Role, Income cap, and key condition confirmed in toggles) clearly align. Set "condition_to_check" to "".
   - "CHECK_CONDITION": Core criteria match, but a prerequisite (e.g. TN Govt school history, SC/ST/OBC/EBC category certificate, Single Girl Child affidavit, UDID card, 80th percentile merit, landholding records, or income certificate) is NOT explicitly confirmed in toggles.
     - State the missing prerequisite clearly in "condition_to_check" as a 1-sentence verification question in ${language}.

6. CONSISTENT SCHEME NAME, GROUNDED LINKS & STRICT LOCALIZATION:
   - Only return schemes present in the provided SCHEME DATASET.
   - "scheme_name" MUST remain in its exact official English name from the dataset.
   - Write ALL natural-language prose in "why_eligible", "condition_to_check", "documents_needed", "official_action", and "missing_info_note" (if included) naturally, fluently, and idiomatically in ${language} (${language === 'Tamil' ? 'Tamil script' : language === 'Hindi' ? 'Devanagari script' : 'clear English'}).
   - Do NOT mix untranslated English sentences into Tamil or Hindi responses.
   - Preserve the official URL(s) from "official_action" verbatim so frontend links remain clickable.
   - STRICT ACRONYM PRESERVATION: Across ALL languages (English, Tamil, and Hindi), ALWAYS keep these exact official administrative and technical terms verbatim in Latin script — NEVER translate, transliterate, or alter them:
     UMIS, EMIS, DBT, e-Sevai, REV-104
     (as well as other official identifiers such as UMIS ID, NSP, UDID, PMMY, PM-KISAN, CMCHIS, TANSCHE).
${deterministicLockBlock}
SCHEME DATASET (source: ${source}, count: ${promptDataset.length}):
${JSON.stringify(promptDataset)}
`;

    const generateWithRetry = async () => {
      const maxAttempts = 3;
      let lastError: unknown;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          return await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: systemInstruction,
            config: {
              temperature: 0,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  matches: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        scheme_name: { type: Type.STRING },
                        fit_level: {
                          type: Type.STRING,
                          enum: ['HIGH', 'CHECK_CONDITION'],
                        },
                        why_eligible: { type: Type.STRING },
                        condition_to_check: { type: Type.STRING },
                        documents_needed: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        official_action: { type: Type.STRING },
                      },
                      required: [
                        'scheme_name',
                        'fit_level',
                        'why_eligible',
                        'condition_to_check',
                        'documents_needed',
                        'official_action',
                      ],
                    },
                  },
                  missing_info_note: { type: Type.STRING },
                },
                required: ['matches'],
              },
            },
          });
        } catch (err) {
          lastError = err;
          const status =
            typeof err === 'object' && err !== null && 'status' in err
              ? Number((err as { status?: unknown }).status)
              : NaN;
          const isTransient = status === 503 || status === 429;
          if (!isTransient || attempt === maxAttempts) {
            throw err;
          }
          await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
        }
      }

      throw lastError;
    };

    const response = await generateWithRetry();

    const parsed = JSON.parse(response.text!) as {
      matches?: RawMatchItem[];
      missing_info_note?: unknown;
    };

    const rawMatches = Array.isArray(parsed?.matches) ? parsed.matches : [];
    const normalizeMatchItem = (
      item: RawMatchItem | undefined,
      override?: MatchReference
    ) => ({
      scheme_name: override ? override.scheme_name : cleanText(item?.scheme_name),
      fit_level: override
        ? override.fit_level
        : item?.fit_level === 'HIGH'
          ? ('HIGH' as const)
          : ('CHECK_CONDITION' as const),
      why_eligible: cleanText(item?.why_eligible),
      condition_to_check:
        (override ? override.fit_level : item?.fit_level) === 'HIGH'
          ? ''
          : cleanText(item?.condition_to_check),
      documents_needed: Array.isArray(item?.documents_needed)
        ? item.documents_needed.map((d) => cleanText(d)).filter(Boolean)
        : [],
      official_action: cleanText(item?.official_action),
    });

    let orderedMatches;
    if (existingMatches.length > 0) {
      const byName = new Map(
        rawMatches.map((m) => [cleanText(m.scheme_name).toLowerCase(), m])
      );
      orderedMatches = existingMatches.map((ref, idx) => {
        const matched = byName.get(ref.scheme_name.toLowerCase()) ?? rawMatches[idx];
        return normalizeMatchItem(matched, ref);
      });
    } else {
      orderedMatches = rawMatches.map((m) => normalizeMatchItem(m));
    }

    return NextResponse.json({
      matches: orderedMatches,
      ...(typeof parsed?.missing_info_note === 'string'
        ? { missing_info_note: parsed.missing_info_note }
        : {}),
      data_source: source,
      dataset_count: schemes.length,
    });
  } catch (error) {
    console.error('API Error in scheme matching:', error);
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? Number((error as { status?: unknown }).status)
        : NaN;
    if (status === 503 || status === 429) {
      return NextResponse.json(
        {
          error:
            'The AI matching service is temporarily experiencing high demand. Please try again in a few seconds.',
        },
        { status }
      );
    }
    return NextResponse.json(
      { error: 'Failed to evaluate schemes. Please try again.' },
      { status: 500 }
    );
  }
}
