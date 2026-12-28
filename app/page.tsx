'use client';

import { useEffect, useRef, useState } from 'react';

type Language = 'English' | 'Tamil' | 'Hindi';

interface MatchItem {
  scheme_name: string;
  fit_level: 'HIGH' | 'CHECK_CONDITION';
  why_eligible: string;
  condition_to_check: string;
  documents_needed: string[];
  official_action: string;
}

interface MatchResults {
  matches: MatchItem[];
  missing_info_note?: string;
}

// Strict Web Speech API locale mapping
const SPEECH_LOCALES: Record<Language, string> = {
  English: 'en-US',
  Tamil: 'ta-IN',
  Hindi: 'hi-IN',
};

// 9 One-Tap Background, Talent & Aspirations Pills
// Note: `label` remains the canonical value sent to /api/match so matching logic is unchanged.
const TOGGLE_OPTIONS = [
  { id: 'govt_school', label: '🏫 TN Govt School (Classes 6–12)' },
  { id: 'first_graduate', label: '🎓 First Graduate in Family' },
  { id: 'academic_merit', label: '🌟 Board Merit (80%+ Score)' },
  { id: 'research_phd', label: '🔬 Research Scholar / Ph.D. Aspirant' },
  { id: 'artisan_trade', label: '🔨 Traditional Artisan / Craftsperson' },
  { id: 'skill_tech', label: '💻 Seeking Skill & Tech Bootcamps' },
  { id: 'single_girl', label: '👧 Single Girl Child' },
  { id: 'ration_card', label: '💳 Holds Smart Ration Card' },
  { id: 'disability', label: '♿ Person with Disability (UDID)' },
] as const;

// Localized display labels for toggle pills (keys match TOGGLE_OPTIONS ids)
const TOGGLE_LABELS: Record<Language, Record<(typeof TOGGLE_OPTIONS)[number]['id'], string>> = {
  English: {
    govt_school: '🏫 TN Govt School (Classes 6–12)',
    first_graduate: '🎓 First Graduate in Family',
    academic_merit: '🌟 Board Merit (80%+ Score)',
    research_phd: '🔬 Research Scholar / Ph.D. Aspirant',
    artisan_trade: '🔨 Traditional Artisan / Craftsperson',
    skill_tech: '💻 Seeking Skill & Tech Bootcamps',
    single_girl: '👧 Single Girl Child',
    ration_card: '💳 Holds Smart Ration Card',
    disability: '♿ Person with Disability (UDID)',
  },
  Tamil: {
    govt_school: '🏫 தமிழ்நாடு அரசுப் பள்ளி (வகுப்பு 6–12)',
    first_graduate: '🎓 குடும்பத்தின் முதல் பட்டதாரி',
    academic_merit: '🌟 பொதுத்தேர்வு தகுதி (80%+ மதிப்பெண்)',
    research_phd: '🔬 ஆராய்ச்சி மாணவர் / Ph.D. விருப்பாளர்',
    artisan_trade: '🔨 பாரம்பரிய கைவினைஞர்',
    skill_tech: '💻 திறன் & தொழில்நுட்ப பயிற்சி',
    single_girl: '👧 ஒரே பெண் குழந்தை',
    ration_card: '💳 ஸ்மார்ட் ரேஷன் அட்டை உள்ளது',
    disability: '♿ மாற்றுத்திறனாளி (UDID)',
  },
  Hindi: {
    govt_school: '🏫 तमिलनाडु सरकारी स्कूल (कक्षा 6–12)',
    first_graduate: '🎓 परिवार में प्रथम स्नातक',
    academic_merit: '🌟 बोर्ड मेरिट (80%+ अंक)',
    research_phd: '🔬 शोध छात्र / Ph.D. आकांक्षी',
    artisan_trade: '🔨 पारंपरिक कारीगर / शिल्पकार',
    skill_tech: '💻 कौशल एवं तकनीकी प्रशिक्षण',
    single_girl: '👧 एकल बालिका',
    ration_card: '💳 स्मार्ट राशन कार्ड धारक',
    disability: '♿ दिव्यांग व्यक्ति (UDID)',
  },
};

// UI Translations for English, Tamil, and Hindi
const UI_TEXT = {
  English: {
    badge: 'Grounded AI • Gemini 3.5 Flash-Lite',
    title: 'SchemeMatch',
    subtitle: 'Discover eligible Central & State government schemes, scholarships, and stipends tailored to your profile.',
    presets: 'Quick Presets:',
    presetTNFemale: '👩 TN Female Student',
    presetTNMale: '👨 TN Male Student',
    presetResearchMerit: '🌟 Merit Scholar',
    presetArtisan: '🔨 Artisan',
    stepLabel: 'Step',
    step1Title: 'Step 1: Profile & Income',
    step2Title: 'Step 2: Background & Aspirations',
    step3Title: 'Step 3: Output Language & Match',
    step1Desc: 'Enter your basic demographics and annual family income.',
    step2Desc: 'Tap all background attributes and career goals that apply to you.',
    step3Desc: 'Choose your target response language and run the match evaluation.',
    age: 'Age',
    gender: 'Gender',
    genderFemale: 'Female',
    genderMale: 'Male',
    state: 'State',
    stateTN: 'Tamil Nadu',
    stateOther: 'Other State',
    role: 'Occupation / Role',
    roleStudent: 'College Student',
    roleResearch: 'PG Research Scholar',
    roleArtisan: 'Artisan / Craftsperson',
    roleFarmer: 'Farmer',
    roleEntrepreneur: 'Micro-Entrepreneur',
    income: 'Annual Family Income',
    incomeUnder2: 'Under ₹2 Lakhs',
    incomeUnder5: 'Under ₹5 Lakhs',
    incomeAbove5: 'Above ₹5 Lakhs',
    targetLang: 'Target Output Language:',
    findSchemes: 'Find Eligible Schemes 🎯',
    evaluating: 'Evaluating Schemes...',
    matchedSchemes: 'Matched Schemes',
    highMatch: '🟢 HIGH MATCH',
    checkCondition: '🟡 CHECK CONDITION',
    conditionToConfirm: 'Condition to Confirm / Action Item:',
    docsNeeded: 'Required Document Checklist:',
    readyLabel: 'Ready',
    nextAction: 'Official Portal / Application Procedure:',
    readAloud: 'Read Aloud',
    speaking: 'Speaking...',
    printChecklist: '🖨️ Print Checklist',
    nextStep: 'Next Step ➔',
    prevStep: '⬅ Back',
    reCalculate: '🔄 Modify Search Profile',
    footerNote: 'SchemeMatch • Grounded against verified scheme rules. Zero data retention.',
  },
  Tamil: {
    badge: 'உறுதிசெய்யப்பட்ட AI • Gemini 3.5 Flash-Lite',
    title: 'SchemeMatch',
    subtitle: 'தனிநபர் விவரம், திறமை மற்றும் கல்வி தகுதிக்கான அரசு திட்டங்களின் துல்லியமான பொருத்தம்.',
    presets: 'விரைவு செய்முறைகள்:',
    presetTNFemale: '👩 தமிழக மாணவி',
    presetTNMale: '👨 தமிழக மாணவர்',
    presetResearchMerit: '🌟 ஆராய்ச்சி / தகுதி',
    presetArtisan: '🔨 கைவினைஞர்',
    stepLabel: 'படி',
    step1Title: 'படி 1: சுயவிவரம் & வருமானம்',
    step2Title: 'படி 2: பின்னணி & இலக்குகள்',
    step3Title: 'படி 3: மொழி & பொருத்தம்',
    step1Desc: 'உங்கள் அடிப்படை தகவல்கள் மற்றும் வருமான விவரங்களை உள்ளிடவும்.',
    step2Desc: 'உங்களுக்குப் பொருந்தும் பின்னணித் தகுதிகளைத் தேர்ந்தெடுக்கவும்.',
    step3Desc: 'முடிவுகளைப் பெற விரும்பும் மொழியைத் தேர்ந்தெடுத்து கணக்கிடவும்.',
    age: 'வயது',
    gender: 'பாலினம்',
    genderFemale: 'பெண்',
    genderMale: 'ஆண்',
    state: 'மாநிலம்',
    stateTN: 'தமிழ்நாடு',
    stateOther: 'பிற மாநிலம்',
    role: 'தொழில் / பங்கு',
    roleStudent: 'கல்லூரி மாணவர்',
    roleResearch: 'முதுகலை ஆராய்ச்சி மாணவர்',
    roleArtisan: 'கைவினைஞர்',
    roleFarmer: 'விவசாயி',
    roleEntrepreneur: 'சிறு தொழில்முனைவோர்',
    income: 'ஆண்டு குடும்ப வருமானம்',
    incomeUnder2: '₹2 லட்சத்திற்கு கீழ்',
    incomeUnder5: '₹5 லட்சத்திற்கு கீழ்',
    incomeAbove5: '₹5 லட்சத்திற்கு மேல்',
    targetLang: 'இலக்கு மொழி:',
    findSchemes: 'பொருந்தும் திட்டங்களைக் கண்டறி 🎯',
    evaluating: 'திட்டங்கள் கணக்கிடப்படுகின்றன...',
    matchedSchemes: 'பொருந்தும் திட்டங்கள்',
    highMatch: '🟢 தகுதியானது (HIGH)',
    checkCondition: '🟡 நிபந்தனையை சரிபார்க்கவும்',
    conditionToConfirm: 'சரிபார்க்க வேண்டிய நிபந்தனை:',
    docsNeeded: 'தேவையான ஆவணங்களின் பட்டியல்:',
    readyLabel: 'தயார்',
    nextAction: 'அதிகாரப்பூர்வ விண்ணப்ப வழிமுறை:',
    readAloud: 'வாசிக்கவும்',
    speaking: 'பேசுகிறது...',
    printChecklist: '🖨️ அச்சிடவும் (Print)',
    nextStep: 'அடுத்த படி ➔',
    prevStep: '⬅ பின்னே',
    reCalculate: '🔄 சுயவிவரத்தை மாற்றுக',
    footerNote: 'SchemeMatch • சரிபார்க்கப்பட்ட திட்ட விதிகள் அடிப்படையில் இயங்குகிறது.',
  },
  Hindi: {
    badge: 'सत्यापित AI • Gemini 3.5 Flash-Lite',
    title: 'SchemeMatch',
    subtitle: 'प्रोफाइल, प्रतिभा और शैक्षणिक योग्यता के आधार पर सरकारी योजनाओं का सटीक मूल्यांकन।',
    presets: 'त्वरित प्रीसेट्स:',
    presetTNFemale: '👩 तमिलनाडु छात्रा',
    presetTNMale: '👨 तमिलनाडु छात्र',
    presetResearchMerit: '🌟 मेधावी छात्र',
    presetArtisan: '🔨 कारीगर',
    stepLabel: 'चरण',
    step1Title: 'चरण 1: प्रोफाइल और आय',
    step2Title: 'चरण 2: पृष्ठभूमि और लक्ष्य',
    step3Title: 'चरण 3: भाषा और मूल्यांकन',
    step1Desc: 'अपनी बुनियादी जनसांख्यिकी और वार्षिक पारिवारिक आय दर्ज करें।',
    step2Desc: 'अपनी पृष्ठभूमि और करियर लक्ष्यों को चुनें।',
    step3Desc: 'अपनी भाषा चुनें और योजना मूल्यांकन शुरू करें।',
    age: 'आयु',
    gender: 'लिंग',
    genderFemale: 'महिला',
    genderMale: 'पुरुष',
    state: 'राज्य',
    stateTN: 'तमिलनाडु',
    stateOther: 'अन्य राज्य',
    role: 'व्यवसाय / भूमिका',
    roleStudent: 'कॉलेज छात्र',
    roleResearch: 'पीजी शोध छात्र',
    roleArtisan: 'कारीगर / शिल्पकार',
    roleFarmer: 'किसान',
    roleEntrepreneur: 'सूक्ष्म उद्यमी',
    income: 'वार्षिक पारिवारिक आय',
    incomeUnder2: '₹2 लाख से कम',
    incomeUnder5: '₹5 लाख से कम',
    incomeAbove5: '₹5 लाख से अधिक',
    targetLang: 'लक्ष्य भाषा:',
    findSchemes: 'योग्य योजनाएं खोजें 🎯',
    evaluating: 'मूल्यांकन जारी है...',
    matchedSchemes: 'पात्र योजनाएं',
    highMatch: '🟢 उच्च पात्रता (HIGH)',
    checkCondition: '🟡 शर्त की जांच करें',
    conditionToConfirm: 'पुष्टि करने हेतु शर्त:',
    docsNeeded: 'आवश्यक दस्तावेजों की सूची:',
    readyLabel: 'तैयार',
    nextAction: 'आधिकारिक पोर्टल / आवेदन चरण:',
    readAloud: 'सुनें',
    speaking: 'बोल रहा है...',
    printChecklist: '🖨️ प्रिंट करें (Print)',
    nextStep: 'अगला चरण ➔',
    prevStep: '⬅ पीछे',
    reCalculate: '🔄 प्रोफाइल बदलें',
    footerNote: 'SchemeMatch • सत्यापित योजना नियमों पर आधारित।',
  },
};

export default function Home() {
  // Step State (1: Profile, 2: Aspirations, 3: Review & Search)
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Form State
  const [age, setAge] = useState('19');
  const [gender, setGender] = useState<'Female' | 'Male'>('Female');
  const [state, setState] = useState('Tamil Nadu');
  const [role, setRole] = useState('College Student');
  const [income, setIncome] = useState('Under 2 Lakhs');
  const [language, setLanguage] = useState<Language>('English');
  const [isLangTransitioning, setIsLangTransitioning] = useState(false);
  const langTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedToggles, setSelectedToggles] = useState<string[]>([]);
  const [checkedDocs, setCheckedDocs] = useState<Record<string, boolean>>({});
  
  // Matching Engine State
  const [results, setResults] = useState<MatchResults | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [speakingScheme, setSpeakingScheme] = useState<string | null>(null);

  const t = UI_TEXT[language];
  const toggleLabels = TOGGLE_LABELS[language];
  const langFadeClass = `transition-opacity duration-150 ${isLangTransitioning ? 'opacity-60' : 'opacity-100'}`;

  useEffect(() => {
    return () => {
      if (langTimerRef.current) clearTimeout(langTimerRef.current);
      if (abortControllerRef.current) abortControllerRef.current.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Helper to convert web URLs into clickable external links
  const renderTextWithLinks = (text: string) => {
    if (!text) return null;
    const urlRegex = /(https?:\/\/[^\s,)]+|(?:[a-zA-Z0-9-]+\.)+(?:gov\.in|nic\.in|in|org|com|edu)[^\s,)]*)/g;
    const parts = text.split(urlRegex);

    return parts.map((part, i) => {
      if (part.match(urlRegex)) {
        const href = part.startsWith('http') ? part : `https://${part}`;
        const cleanHref = href.replace(/[.,;)]+$/, '');
        const cleanLabel = part.replace(/[.,;)]+$/, '');
        return (
          <a
            key={i}
            href={cleanHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-teal-700 hover:text-teal-900 underline font-extrabold transition-colors px-1 py-0.5 rounded bg-teal-100/80 inline-flex items-center gap-1 mx-0.5"
          >
            🌐 {cleanLabel}
          </a>
        );
      }
      return part;
    });
  };

  // Toggle Selection
  const toggleOption = (label: string) => {
    setSelectedToggles((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  };

  // Preset Handlers
  const applyPresetTNFemaleStudent = () => {
    setAge('19');
    setGender('Female');
    setState('Tamil Nadu');
    setRole('College Student');
    setIncome('Under 2 Lakhs');
    setSelectedToggles(['🏫 TN Govt School (Classes 6–12)', '🎓 First Graduate in Family']);
    setCurrentStep(1);
  };

  const applyPresetTNMaleStudent = () => {
    setAge('19');
    setGender('Male');
    setState('Tamil Nadu');
    setRole('College Student');
    setIncome('Under 2 Lakhs');
    setSelectedToggles(['🏫 TN Govt School (Classes 6–12)']);
    setCurrentStep(1);
  };

  const applyPresetResearchMerit = () => {
    setAge('22');
    setGender('Female');
    setState('Tamil Nadu');
    setRole('Post-Graduate Research Scholar');
    setIncome('Under 5 Lakhs');
    setSelectedToggles(['🌟 Board Merit (80%+ Score)', '🔬 Research Scholar / Ph.D. Aspirant']);
    setCurrentStep(1);
  };

  const applyPresetArtisan = () => {
    setAge('38');
    setGender('Male');
    setState('Tamil Nadu');
    setRole('Artisan / Craftsperson');
    setIncome('Under 2 Lakhs');
    setSelectedToggles(['🔨 Traditional Artisan / Craftsperson']);
    setCurrentStep(1);
  };

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingScheme(null);
  };

  // Run Backend API Matching
  const runMatching = async (
    targetLang: Language,
    options?: { preserveState?: boolean }
  ) => {
    const preserveState = !!options?.preserveState && !!results?.matches?.length;

    // Abort any previous in-flight request so rapid language switches never overwrite newer results
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (preserveState) {
      setIsTranslating(true);
    } else {
      setLoading(true);
      setCheckedDocs({});
    }
    setErrorMessage(null);

    try {
      const payload: Record<string, unknown> = {
        age,
        gender,
        state,
        role,
        income,
        toggles: selectedToggles,
        language: targetLang,
      };

      if (preserveState && results?.matches) {
        payload.existing_matches = results.matches.map((m) => ({
          scheme_name: m.scheme_name,
          fit_level: m.fit_level,
        }));
      }

      const res = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (controller.signal.aborted) return;

      if (!res.ok) {
        const message =
          typeof data?.error === 'string' && data.error.trim().length > 0
            ? data.error
            : `Unable to evaluate schemes right now (HTTP ${res.status}).`;
        setErrorMessage(message);
        return;
      }

      // Only replace results when the backend returns a valid matches array
      if (Array.isArray(data?.matches)) {
        setResults(data);
      } else {
        setErrorMessage('Received an unexpected response from the matching service.');
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setErrorMessage(
        e instanceof Error && e.message
          ? e.message
          : 'Network error while evaluating schemes. Please try again.'
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setLoading(false);
        setIsTranslating(false);
      }
    }
  };

  const handleLanguageChange = (newLang: Language) => {
    if (newLang === language) return;

    // Immediately stop any active speech before switching languages
    stopSpeech();

    // Subtle fade transition to prevent abrupt text flicker
    setIsLangTransitioning(true);
    if (langTimerRef.current) clearTimeout(langTimerRef.current);
    setLanguage(newLang);
    langTimerRef.current = setTimeout(() => {
      setIsLangTransitioning(false);
      langTimerRef.current = null;
    }, 150);

    // Keep existing results and checkedDocs intact while re-fetching in the new language
    if (results?.matches?.length) {
      runMatching(newLang, { preserveState: true });
    }
  };

  // Web Speech API Read Aloud
  const speakText = (text: string, schemeName: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      alert('Text-to-speech is not supported in this browser.');
      return;
    }

    const wasSameScheme = speakingScheme === schemeName;

    // Always cancel any active utterance before toggling or starting a new one
    window.speechSynthesis.cancel();

    if (wasSameScheme) {
      setSpeakingScheme(null);
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = SPEECH_LOCALES[language];

    utterance.onend = () => setSpeakingScheme(null);
    utterance.onerror = () => setSpeakingScheme(null);

    setSpeakingScheme(schemeName);
    window.speechSynthesis.speak(utterance);
  };

  const toggleDocCheck = (docKey: string) => {
    setCheckedDocs((prev) => ({ ...prev, [docKey]: !prev[docKey] }));
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  return (
    <main className="min-h-screen bg-slate-900 text-slate-100 py-8 px-4 sm:px-6 lg:px-8 font-sans selection:bg-teal-500 selection:text-slate-950">
      <div className="max-w-4xl mx-auto space-y-6">
        
        {/* Main Card Wrapper */}
        <div className="bg-slate-950 rounded-3xl shadow-2xl border border-teal-900/60 overflow-hidden">
          
          {/* Header Banner - Midnight Teal Theme */}
          <div className="bg-gradient-to-r from-teal-950 via-slate-900 to-teal-950 text-white p-6 sm:p-8 border-b border-teal-900/40">
            <div className={`flex flex-col md:flex-row md:items-center justify-between gap-6 ${langFadeClass}`}>
              <div>
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-bold bg-teal-500/20 text-teal-300 border border-teal-500/30 mb-3">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  {t.badge}
                </span>
                <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white flex items-center gap-2">
                  ⚡ {t.title}
                </h1>
                <p className="text-xs sm:text-sm text-teal-200/80 mt-2 leading-relaxed max-w-xl">
                  {t.subtitle}
                </p>
              </div>

              {/* Demo Presets Bar */}
              <div className="bg-slate-900/90 backdrop-blur-md p-3.5 rounded-2xl border border-teal-800/40 space-y-2 shrink-0">
                <span className="text-[11px] font-extrabold text-teal-300 uppercase tracking-wider block">
                  {t.presets}
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={applyPresetTNFemaleStudent}
                    className="px-2.5 py-1.5 text-xs font-bold rounded-xl bg-pink-500/20 text-pink-200 border border-pink-400/30 hover:bg-pink-500/30 transition active:scale-95 text-left"
                  >
                    {t.presetTNFemale}
                  </button>
                  <button
                    type="button"
                    onClick={applyPresetTNMaleStudent}
                    className="px-2.5 py-1.5 text-xs font-bold rounded-lg bg-blue-500/20 text-blue-200 border border-blue-400/30 hover:bg-blue-500/30 transition active:scale-95 text-left"
                  >
                    {t.presetTNMale}
                  </button>
                  <button
                    type="button"
                    onClick={applyPresetResearchMerit}
                    className="px-2.5 py-1.5 text-xs font-bold rounded-lg bg-purple-500/20 text-purple-200 border border-purple-400/30 hover:bg-purple-500/30 transition active:scale-95 text-left"
                  >
                    {t.presetResearchMerit}
                  </button>
                  <button
                    type="button"
                    onClick={applyPresetArtisan}
                    className="px-2.5 py-1.5 text-xs font-bold rounded-lg bg-amber-500/20 text-amber-200 border border-amber-400/30 hover:bg-amber-500/30 transition active:scale-95 text-left"
                  >
                    {t.presetArtisan}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Wizard Step Indicator Bar */}
          <div className="bg-slate-900/80 px-6 py-4 border-b border-teal-900/40">
            <div className="flex items-center justify-between max-w-md mx-auto">
              {[1, 2, 3].map((stepNum) => {
                const isActive = currentStep === stepNum;
                const isCompleted = currentStep > stepNum;
                return (
                  <button
                    key={stepNum}
                    type="button"
                    onClick={() => setCurrentStep(stepNum)}
                    className="flex items-center gap-2 group focus:outline-none"
                  >
                    <div
                      className={`w-9 h-9 rounded-xl font-black text-xs flex items-center justify-center transition-all ${
                        isActive
                          ? 'bg-emerald-500 text-slate-950 ring-4 ring-emerald-500/20 scale-105'
                          : isCompleted
                          ? 'bg-teal-900 text-teal-300 border border-teal-700'
                          : 'bg-slate-800 text-slate-400 border border-slate-700'
                      }`}
                    >
                      {isCompleted ? '✓' : stepNum}
                    </div>
                    <span
                      className={`text-xs font-extrabold hidden sm:inline ${langFadeClass} ${
                        isActive ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {t.stepLabel} {stepNum}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Form Step Pages Body */}
          <div className={`p-6 sm:p-8 space-y-6 bg-slate-950 ${langFadeClass}`}>
            
            {/* PAGE / STEP 1: Basic Profile & Income */}
            {currentStep === 1 && (
              <div className="space-y-6 animate-fadeIn">
                <div>
                  <h2 className="text-lg font-black text-teal-300">{t.step1Title}</h2>
                  <p className="text-xs text-slate-400 mt-1">{t.step1Desc}</p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="bg-slate-900 p-3 rounded-2xl border border-teal-900/50">
                    <label className="block text-xs font-bold text-teal-400 uppercase tracking-wider mb-1.5">{t.age}</label>
                    <input
                      type="number"
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      className="w-full bg-slate-950 text-white border border-slate-700 rounded-xl p-2.5 text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>

                  <div className="bg-slate-900 p-3 rounded-2xl border border-teal-900/50">
                    <label className="block text-xs font-bold text-teal-400 uppercase tracking-wider mb-1.5">{t.gender}</label>
                    <select
                      value={gender}
                      onChange={(e) => setGender(e.target.value as 'Female' | 'Male')}
                      className="w-full bg-slate-950 text-white border border-slate-700 rounded-xl p-2.5 text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none cursor-pointer"
                    >
                      <option value="Female">{t.genderFemale}</option>
                      <option value="Male">{t.genderMale}</option>
                    </select>
                  </div>

                  <div className="bg-slate-900 p-3 rounded-2xl border border-teal-900/50">
                    <label className="block text-xs font-bold text-teal-400 uppercase tracking-wider mb-1.5">{t.state}</label>
                    <select
                      value={state}
                      onChange={(e) => setState(e.target.value)}
                      className="w-full bg-slate-950 text-white border border-slate-700 rounded-xl p-2.5 text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none cursor-pointer"
                    >
                      <option value="Tamil Nadu">{t.stateTN}</option>
                      <option value="Other State">{t.stateOther}</option>
                    </select>
                  </div>

                  <div className="bg-slate-900 p-3 rounded-2xl border border-teal-900/50 col-span-2 sm:col-span-1">
                    <label className="block text-xs font-bold text-teal-400 uppercase tracking-wider mb-1.5">{t.role}</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full bg-slate-950 text-white border border-slate-700 rounded-xl p-2.5 text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none cursor-pointer"
                    >
                      <option value="College Student">{t.roleStudent}</option>
                      <option value="Post-Graduate Research Scholar">{t.roleResearch}</option>
                      <option value="Artisan / Craftsperson">{t.roleArtisan}</option>
                      <option value="Farmer">{t.roleFarmer}</option>
                      <option value="Micro-Entrepreneur">{t.roleEntrepreneur}</option>
                    </select>
                  </div>

                  <div className="bg-slate-900 p-3 rounded-2xl border border-teal-900/50 col-span-2 sm:col-span-1">
                    <label className="block text-xs font-bold text-teal-400 uppercase tracking-wider mb-1.5">{t.income}</label>
                    <select
                      value={income}
                      onChange={(e) => setIncome(e.target.value)}
                      className="w-full bg-slate-950 text-white border border-slate-700 rounded-xl p-2.5 text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none cursor-pointer"
                    >
                      <option value="Under 2 Lakhs">{t.incomeUnder2}</option>
                      <option value="Under 5 Lakhs">{t.incomeUnder5}</option>
                      <option value="Above 5 Lakhs">{t.incomeAbove5}</option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(2)}
                    className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-7 py-3 rounded-xl shadow-lg shadow-emerald-500/20 transition active:scale-95 text-sm"
                  >
                    {t.nextStep}
                  </button>
                </div>
              </div>
            )}

            {/* PAGE / STEP 2: Background & Aspirations Pills */}
            {currentStep === 2 && (
              <div className="space-y-6 animate-fadeIn">
                <div>
                  <h2 className="text-lg font-black text-teal-300">{t.step2Title}</h2>
                  <p className="text-xs text-slate-400 mt-1">{t.step2Desc}</p>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {TOGGLE_OPTIONS.map((opt) => {
                    const active = selectedToggles.includes(opt.label);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleOption(opt.label)}
                        className={`px-4 py-3 rounded-2xl text-xs font-bold border transition-all duration-150 active:scale-95 ${
                          active
                            ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/20 font-black'
                            : 'bg-slate-900 text-slate-300 border-teal-900/60 hover:bg-slate-800'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {toggleLabels[opt.id]}
                      </button>
                    );
                  })}
                </div>

                <div className="flex justify-between items-center pt-4">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(1)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-6 py-3 rounded-xl transition text-sm"
                  >
                    {t.prevStep}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(3)}
                    className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-7 py-3 rounded-xl shadow-lg shadow-emerald-500/20 transition active:scale-95 text-sm"
                  >
                    {t.nextStep}
                  </button>
                </div>
              </div>
            )}

            {/* PAGE / STEP 3: Language & Trigger Match */}
            {currentStep === 3 && (
              <div className="space-y-6 animate-fadeIn">
                <div>
                  <h2 className="text-lg font-black text-teal-300">{t.step3Title}</h2>
                  <p className="text-xs text-slate-400 mt-1">{t.step3Desc}</p>
                </div>

                <div className="bg-slate-900 p-5 rounded-2xl border border-teal-900/50 space-y-4">
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <span className="text-xs font-bold text-teal-300 uppercase tracking-wider">{t.targetLang}</span>
                    <div className="flex items-center gap-2">
                      {(['English', 'Tamil', 'Hindi'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => handleLanguageChange(lang)}
                          className={`px-4 py-2 text-xs rounded-xl font-black transition duration-150 ${
                            language === lang
                              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-between items-center pt-4">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(2)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-6 py-3 rounded-xl transition text-sm"
                  >
                    {t.prevStep}
                  </button>
                  <button
                    type="button"
                    onClick={() => runMatching(language)}
                    disabled={loading}
                    className="bg-gradient-to-r from-teal-500 to-emerald-400 hover:from-teal-400 hover:to-emerald-300 text-slate-950 px-8 py-3.5 rounded-xl font-black text-sm shadow-xl shadow-emerald-500/25 transition active:scale-95 disabled:opacity-50"
                  >
                    {loading ? t.evaluating : t.findSchemes}
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>

        {/* Inline Error Banner (preserves existing results & checklist) */}
        {errorMessage && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 bg-rose-950/70 border border-rose-500/50 text-rose-200 px-5 py-3.5 rounded-2xl text-xs font-semibold shadow-lg"
          >
            <span>⚠️ {errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-rose-300 hover:text-white font-black px-2 py-0.5 rounded-lg hover:bg-rose-900/50 transition"
              aria-label="Dismiss error"
            >
              ✕
            </button>
          </div>
        )}

        {/* Dynamic Results Display */}
        {results?.matches && (
          <div className={`space-y-4 animate-fadeIn ${langFadeClass}`}>
            
            {/* Results Header Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-950 p-5 rounded-3xl border border-teal-900/60 shadow-xl">
              <div>
                <h2 className="text-xl font-black text-white tracking-tight flex items-center gap-2">
                  🎯 {t.matchedSchemes} ({results.matches.length})
                </h2>
                {results.missing_info_note && (
                  <p className="text-xs text-amber-400 font-semibold mt-0.5">
                    ℹ️ {results.missing_info_note}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="text-xs px-3.5 py-2 rounded-xl font-bold bg-slate-800 text-teal-300 hover:bg-slate-700 transition"
                >
                  {t.reCalculate}
                </button>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="text-xs px-4 py-2 rounded-xl font-black bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition shadow-md"
                >
                  {t.printChecklist}
                </button>
              </div>
            </div>

            {/* Scheme Cards */}
            <div className="relative space-y-5">
              {isTranslating && (
                <div
                  role="status"
                  aria-live="polite"
                  className="sticky top-4 z-10 flex justify-center pointer-events-none"
                >
                  <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-slate-900/95 border border-emerald-500/40 text-emerald-300 text-xs font-bold shadow-xl backdrop-blur-sm">
                    <span className="w-3.5 h-3.5 border-2 border-emerald-400/30 border-t-emerald-400 rounded-full animate-spin"></span>
                    <span>{t.evaluating}</span>
                  </div>
                </div>
              )}
              {results.matches.map((item: MatchItem, idx: number) => {
                const isHigh = item.fit_level === 'HIGH';
                
                // Document Progress Counter (strictly index-keyed by schemeIdx-docIdx)
                const totalDocs = item.documents_needed.length;
                const completedDocs = item.documents_needed.filter(
                  (_: string, dIdx: number) => checkedDocs[`${idx}-${dIdx}`]
                ).length;
                const progressPercent = totalDocs > 0 ? Math.round((completedDocs / totalDocs) * 100) : 0;

                return (
                  <div
                    key={idx}
                    className={`relative p-6 sm:p-7 rounded-3xl border-2 bg-slate-950 shadow-2xl transition-all duration-150 ${
                      isHigh
                        ? 'border-emerald-500/80 shadow-emerald-500/5'
                        : 'border-amber-500/80 shadow-amber-500/5'
                    } ${isTranslating ? 'opacity-65' : 'opacity-100'}`}
                  >
                    {isTranslating && (
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 rounded-3xl bg-slate-950/20 backdrop-blur-[1px] pointer-events-none"
                      />
                    )}
                    {/* Header Badge & Speech Read-Aloud */}
                    <div className="flex items-center justify-between mb-4 border-b border-slate-900 pb-3">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase ${
                          isHigh
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                            : 'bg-amber-500/10 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {isHigh ? t.highMatch : t.checkCondition}
                      </span>

                      <button
                        type="button"
                        onClick={() => speakText(item.why_eligible, item.scheme_name)}
                        className={`flex items-center gap-1.5 text-xs px-3.5 py-1.5 rounded-xl font-bold border transition ${
                          speakingScheme === item.scheme_name
                            ? 'bg-emerald-500 text-slate-950 border-emerald-400 animate-pulse font-black'
                            : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                        }`}
                      >
                        {speakingScheme === item.scheme_name ? `🔊 ${t.speaking}` : `🔊 ${t.readAloud}`}
                      </button>
                    </div>

                    {/* Scheme Title & Description */}
                    <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight">{item.scheme_name}</h3>
                    
                    <p className="text-sm text-slate-300 mt-2.5 mb-4 leading-relaxed font-medium">
                      {item.why_eligible}
                    </p>

                    {/* Condition to Confirm Warning Box */}
                    {!isHigh && item.condition_to_check && (
                      <div className="bg-amber-950/40 border-l-4 border-amber-500 p-4 rounded-r-2xl my-4">
                        <div className="flex items-center gap-2">
                          <span className="text-amber-400 text-base">⚠️</span>
                          <span className="text-xs font-black text-amber-300 uppercase tracking-wider">
                            {t.conditionToConfirm}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-amber-200 mt-1.5 pl-6 leading-relaxed">
                          &ldquo;{item.condition_to_check}&rdquo;
                        </p>
                      </div>
                    )}

                    {/* Document Checklist & Action Steps */}
                    <div className="bg-slate-900/90 p-4 sm:p-5 rounded-2xl border border-teal-950 space-y-4 mt-4">
                      <div>
                        <div className="flex items-center justify-between mb-2.5">
                          <span className="text-xs font-black text-teal-300 uppercase tracking-wider">
                            {t.docsNeeded}
                          </span>
                          <span className="text-xs font-bold text-emerald-400 bg-emerald-950/80 px-2.5 py-0.5 rounded-full border border-emerald-800">
                            {completedDocs} / {totalDocs} {t.readyLabel} ({progressPercent}%)
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {item.documents_needed.map((doc: string, dIdx: number) => {
                            const docKey = `${idx}-${dIdx}`;
                            const isChecked = !!checkedDocs[docKey];
                            return (
                              <label
                                key={dIdx}
                                className={`flex items-center gap-2.5 p-2.5 rounded-xl text-xs font-semibold cursor-pointer select-none transition ${
                                  isChecked
                                    ? 'bg-emerald-950/50 text-slate-500 line-through border border-emerald-900/50'
                                    : 'bg-slate-950 text-slate-200 border border-slate-800 hover:bg-slate-900'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleDocCheck(docKey)}
                                  className="rounded border-slate-700 text-emerald-500 focus:ring-emerald-500 h-4 w-4 bg-slate-900"
                                />
                                <span>{doc}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      {/* Official Application Procedure Box */}
                      <div className="border-t border-slate-800 pt-3.5 bg-slate-950/80 -mx-4 -mb-4 sm:-mx-5 sm:-mb-5 p-4 sm:p-5 rounded-b-2xl">
                        <span className="text-xs font-black text-teal-400 uppercase tracking-wider block mb-1">
                          {t.nextAction}
                        </span>
                        <div className="text-xs font-semibold text-slate-200 leading-relaxed">
                          {renderTextWithLinks(item.official_action)}
                        </div>
                      </div>
                    </div>

                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Footer */}
        <footer className={`text-center text-xs text-slate-500 py-4 ${langFadeClass}`}>
          <p>{t.footerNote}</p>
        </footer>
      </div>
    </main>
  );
}