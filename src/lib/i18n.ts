import type { SupportedLanguage } from '../types/findora';

export const LANGUAGE_OPTIONS: { code: SupportedLanguage; label: string; nativeLabel: string; speechLocale: string }[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', speechLocale: 'en-US' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', speechLocale: 'hi-IN' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', speechLocale: 'te-IN' },
];

export type TranslationKey =
  | 'nav.dashboard'
  | 'nav.reportLost'
  | 'nav.reportFound'
  | 'nav.myReports'
  | 'nav.matches'
  | 'nav.claims'
  | 'nav.notifications'
  | 'nav.recovery'
  | 'nav.signOut'
  | 'nav.searchPlaceholder'
  | 'nav.searchShortcut'
  | 'header.reportLost'
  | 'header.reportFound'
  | 'header.language'
  | 'dashboard.welcome'
  | 'dashboard.subtitleUser'
  | 'dashboard.subtitleStaff'
  | 'dashboard.kpiReports'
  | 'dashboard.kpiReportsSub'
  | 'dashboard.kpiMatches'
  | 'dashboard.kpiMatchesSub'
  | 'dashboard.kpiClaims'
  | 'dashboard.kpiClaimsSub'
  | 'dashboard.kpiUnread'
  | 'dashboard.kpiUnreadSub'
  | 'dashboard.myCases'
  | 'dashboard.recentActivity'
  | 'dashboard.emptyTitle'
  | 'dashboard.emptyDesc'
  | 'dashboard.emptyAction'
  | 'agent.title'
  | 'agent.connected'
  | 'agent.setupRequired'
  | 'agent.lastRun'
  | 'agent.neverRun'
  | 'agent.stepAnalyze'
  | 'agent.stepRetrieve'
  | 'agent.stepMatch'
  | 'agent.stepVerify'
  | 'agent.statusIdle'
  | 'checklist.title'
  | 'checklist.progress'
  | 'checklist.stepReport'
  | 'checklist.stepMatch'
  | 'checklist.stepVerify'
  | 'checklist.stepHandover'
  | 'stepper.reported'
  | 'stepper.matched'
  | 'stepper.verifying'
  | 'stepper.handover'
  | 'stepper.recovered'
  | 'stepper.closed'
  | 'nearby.title'
  | 'nearby.subtitle'
  | 'nearby.mapFallbackNote'
  | 'nearby.empty'
  | 'nearby.viewMap'
  | 'nearby.viewList'
  | 'impact.title'
  | 'impact.recovered'
  | 'impact.avgMatchTime'
  | 'impact.passRate'
  | 'search.title'
  | 'search.inputPlaceholder'
  | 'search.categoryAll'
  | 'search.dateAll'
  | 'search.date24h'
  | 'search.date7d'
  | 'search.date30d'
  | 'search.statusAll'
  | 'search.noResults'
  | 'search.close'
  | 'report.lostHeading'
  | 'report.foundHeading'
  | 'report.inputLanguage'
  | 'report.inputLanguageHint'
  | 'report.voiceStart'
  | 'report.voiceStop'
  | 'report.voiceListening'
  | 'report.voiceUnsupported'
  | 'handover.ownerTitle'
  | 'handover.generateCode'
  | 'handover.regenerateCode'
  | 'handover.ownerNotice'
  | 'handover.expiresIn'
  | 'handover.expired'
  | 'handover.copyCode'
  | 'handover.copied'
  | 'handover.verifierTitle'
  | 'handover.verifierPlaceholder'
  | 'handover.verifyButton'
  | 'handover.verifiedSuccess';

const TRANSLATIONS: Record<SupportedLanguage, Record<TranslationKey, string>> = {
  en: {
    'nav.dashboard': 'Dashboard',
    'nav.reportLost': 'Report Lost',
    'nav.reportFound': 'Report Found',
    'nav.myReports': 'My Reports',
    'nav.matches': 'Potential Matches',
    'nav.claims': 'Claims & Verification',
    'nav.notifications': 'Notifications',
    'nav.recovery': 'Recovery Hubs',
    'nav.signOut': 'Sign out',
    'nav.searchPlaceholder': 'Search reports...',
    'nav.searchShortcut': 'Press / to search',
    'header.reportLost': 'Report Lost',
    'header.reportFound': 'Report Found',
    'header.language': 'Interface language',
    'dashboard.welcome': 'Welcome back',
    'dashboard.subtitleUser':
      'Track your cases, review grounded AI matches, and coordinate verified handovers from real account data.',
    'dashboard.subtitleStaff':
      'Hub Staff access active — manage Recovery Hubs, custody receipts, and code-verified handovers.',
    'dashboard.kpiReports': 'My Reports',
    'dashboard.kpiReportsSub': 'Active & archived listings',
    'dashboard.kpiMatches': 'Potential Matches',
    'dashboard.kpiMatchesSub': 'Grounded AI candidates',
    'dashboard.kpiClaims': 'Pending Claims',
    'dashboard.kpiClaimsSub': 'Awaiting answers or review',
    'dashboard.kpiUnread': 'Unread Notifications',
    'dashboard.kpiUnreadSub': 'Deduplicated alerts',
    'dashboard.myCases': 'Your Case Progress',
    'dashboard.recentActivity': 'Recent Activity',
    'dashboard.emptyTitle': 'No reports or matches yet',
    'dashboard.emptyDesc':
      'Your workspace starts clean with real data only. Submit a lost or found report to run server-side Gemini analysis and discover potential matches.',
    'dashboard.emptyAction': 'Report your first item',
    'agent.title': 'Detective Agent',
    'agent.connected': 'Gemini Connected',
    'agent.setupRequired': 'Gemini Setup Required',
    'agent.lastRun': 'Last run',
    'agent.neverRun': 'Standing by — no runs recorded yet',
    'agent.stepAnalyze': 'Analyze',
    'agent.stepRetrieve': 'Retrieve',
    'agent.stepMatch': 'Match',
    'agent.stepVerify': 'Verify',
    'agent.statusIdle': 'Ready for next lost or found report',
    'checklist.title': 'Getting Started',
    'checklist.progress': 'completed',
    'checklist.stepReport': 'Report a lost or found item',
    'checklist.stepMatch': 'Review a potential match',
    'checklist.stepVerify': 'Answer an ownership verification',
    'checklist.stepHandover': 'Complete a verified handover',
    'stepper.reported': 'Reported',
    'stepper.matched': 'Matched',
    'stepper.verifying': 'Verifying',
    'stepper.handover': 'Handover',
    'stepper.recovered': 'Recovered',
    'stepper.closed': 'Closed',
    'nearby.title': 'Nearby Open Reports',
    'nearby.subtitle': 'Locations are fuzzed to ~1.1 km neighborhoods to protect reporter privacy.',
    'nearby.mapFallbackNote':
      'Google Maps Map ID is not configured — displaying accessible neighborhood list view.',
    'nearby.empty': 'No open lost or found reports have been filed yet.',
    'nearby.viewMap': 'Map View',
    'nearby.viewList': 'List View',
    'impact.title': 'Verified Recovery Impact',
    'impact.recovered': 'Items Recovered',
    'impact.avgMatchTime': 'Avg. Time to Match',
    'impact.passRate': 'Verification Pass Rate',
    'search.title': 'Global Report Search',
    'search.inputPlaceholder': 'Search by title, brand, color, neighborhood, or English-normalized traits...',
    'search.categoryAll': 'All Categories',
    'search.dateAll': 'Any Date',
    'search.date24h': 'Last 24 Hours',
    'search.date7d': 'Last 7 Days',
    'search.date30d': 'Last 30 Days',
    'search.statusAll': 'All Statuses',
    'search.noResults': 'No reports match your current search and filter criteria.',
    'search.close': 'Close search',
    'report.lostHeading': 'Report a Lost Item',
    'report.foundHeading': 'Report a Found Item',
    'report.inputLanguage': 'Description & Voice Input Language',
    'report.inputLanguageHint':
      'Write or speak in English, Hindi, or Telugu. Your original text is preserved while Gemini normalizes attributes to English for cross-language matching.',
    'report.voiceStart': 'Voice input',
    'report.voiceStop': 'Stop listening',
    'report.voiceListening': 'Listening...',
    'report.voiceUnsupported': 'Voice input is not supported in this browser',
    'handover.ownerTitle': 'One-Time Handover Code & QR (Owner Only)',
    'handover.generateCode': 'Generate One-Time Handover Code',
    'handover.regenerateCode': 'Generate Fresh Code',
    'handover.ownerNotice':
      'Shown only to you. Share this single-use code or QR in person when receiving your item so the finder or Hub Staff can confirm recovery.',
    'handover.expiresIn': 'Expires in',
    'handover.expired': 'Code expired — generate a new code',
    'handover.copyCode': 'Copy code',
    'handover.copied': 'Copied',
    'handover.verifierTitle': 'Confirm Recovery via Owner Handover Code',
    'handover.verifierPlaceholder': 'Enter 6-character code (e.g., ABC-123) or paste QR payload',
    'handover.verifyButton': 'Verify & Confirm Recovery',
    'handover.verifiedSuccess': 'Handover code verified server-side — recovery confirmed.',
  },
  hi: {
    'nav.dashboard': 'डैशबोर्ड',
    'nav.reportLost': 'खोया सामान रिपोर्ट',
    'nav.reportFound': 'मिला सामान रिपोर्ट',
    'nav.myReports': 'मेरी रिपोर्ट्स',
    'nav.matches': 'संभावित मिलान',
    'nav.claims': 'दावे और सत्यापन',
    'nav.notifications': 'सूचनाएं',
    'nav.recovery': 'रिकवरी हब',
    'nav.signOut': 'साइन आउट',
    'nav.searchPlaceholder': 'रिपोर्ट खोजें...',
    'nav.searchShortcut': 'खोजने के लिए / दबाएं',
    'header.reportLost': 'खोया रिपोर्ट',
    'header.reportFound': 'मिला रिपोर्ट',
    'header.language': 'इंटरफ़ेस भाषा',
    'dashboard.welcome': 'वापसी पर स्वागत है',
    'dashboard.subtitleUser':
      'वास्तविक डेटा के साथ अपने केस, एआई मिलान और सत्यापित हैंडओवर को ट्रैक करें।',
    'dashboard.subtitleStaff':
      'हब स्टाफ़ एक्सेस सक्रिय — रिकवरी हब, कस्टडी और कोड-सत्यापित हैंडओवर प्रबंधित करें।',
    'dashboard.kpiReports': 'मेरी रिपोर्ट्स',
    'dashboard.kpiReportsSub': 'सक्रिय और संग्रहित सूचियां',
    'dashboard.kpiMatches': 'संभावित मिलान',
    'dashboard.kpiMatchesSub': 'तथ्य-आधारित एआई मिलान',
    'dashboard.kpiClaims': 'लंबित दावे',
    'dashboard.kpiClaimsSub': 'उत्तर या समीक्षा की प्रतीक्षा',
    'dashboard.kpiUnread': 'अपठित सूचनाएं',
    'dashboard.kpiUnreadSub': 'डुप्लिकेट-रहित अलर्ट',
    'dashboard.myCases': 'आपके केस की प्रगति',
    'dashboard.recentActivity': 'हाल की गतिविधि',
    'dashboard.emptyTitle': 'अभी कोई रिपोर्ट या मिलान नहीं',
    'dashboard.emptyDesc':
      'आपका कार्यक्षेत्र केवल वास्तविक डेटा से शुरू होता है। जेमिनी विश्लेषण शुरू करने के लिए खोया या मिला सामान रिपोर्ट करें।',
    'dashboard.emptyAction': 'अपनी पहली रिपोर्ट दर्ज करें',
    'agent.title': 'डिटेक्टिव एजेंट',
    'agent.connected': 'जेमिनी कनेक्टेड',
    'agent.setupRequired': 'जेमिनी सेटअप आवश्यक',
    'agent.lastRun': 'अंतिम संचालन',
    'agent.neverRun': 'तैयार — अभी तक कोई संचालन नहीं',
    'agent.stepAnalyze': 'विश्लेषण',
    'agent.stepRetrieve': 'खोज',
    'agent.stepMatch': 'मिलान',
    'agent.stepVerify': 'सत्यापन',
    'agent.statusIdle': 'अगली रिपोर्ट के लिए तैयार',
    'checklist.title': 'शुरुआत करें',
    'checklist.progress': 'पूर्ण',
    'checklist.stepReport': 'खोया या मिला सामान रिपोर्ट करें',
    'checklist.stepMatch': 'संभावित मिलान की समीक्षा करें',
    'checklist.stepVerify': 'स्वामित्व सत्यापन प्रश्नों का उत्तर दें',
    'checklist.stepHandover': 'सत्यापित हैंडओवर पूरा करें',
    'stepper.reported': 'रिपोर्ट किया',
    'stepper.matched': 'मिलान हुआ',
    'stepper.verifying': 'सत्यापन जारी',
    'stepper.handover': 'हैंडओवर',
    'stepper.recovered': 'प्राप्त हुआ',
    'stepper.closed': 'बंद',
    'nearby.title': 'आस-पास की सक्रिय रिपोर्ट्स',
    'nearby.subtitle': 'गोपनीयता के लिए स्थान लगभग ~1.1 किमी क्षेत्र तक सीमित रखे जाते हैं।',
    'nearby.mapFallbackNote':
      'Google Maps Map ID कॉन्फ़िगर नहीं है — सुलभ सूची दृश्य दिखाया जा रहा है।',
    'nearby.empty': 'अभी तक कोई सक्रिय रिपोर्ट दर्ज नहीं हुई है।',
    'nearby.viewMap': 'मैप दृश्य',
    'nearby.viewList': 'सूची दृश्य',
    'impact.title': 'सत्यापित रिकवरी प्रभाव',
    'impact.recovered': 'प्राप्त वस्तुएं',
    'impact.avgMatchTime': 'औसत मिलान समय',
    'impact.passRate': 'सत्यापन सफलता दर',
    'search.title': 'वैश्विक रिपोर्ट खोज',
    'search.inputPlaceholder': 'नाम, ब्रांड, रंग, क्षेत्र या विशेषताओं से खोजें...',
    'search.categoryAll': 'सभी श्रेणियां',
    'search.dateAll': 'कोई भी तिथि',
    'search.date24h': 'पिछले 24 घंटे',
    'search.date7d': 'पिछले 7 दिन',
    'search.date30d': 'पिछले 30 दिन',
    'search.statusAll': 'सभी स्थितियां',
    'search.noResults': 'आपकी खोज और फ़िल्टर से कोई रिपोर्ट मेल नहीं खाती।',
    'search.close': 'खोज बंद करें',
    'report.lostHeading': 'खोए हुए सामान की रिपोर्ट करें',
    'report.foundHeading': 'मिले हुए सामान की रिपोर्ट करें',
    'report.inputLanguage': 'विवरण और वॉइस इनपुट भाषा',
    'report.inputLanguageHint':
      'अंग्रेज़ी, हिन्दी या तेलुगु में लिखें या बोलें। आपका मूल पाठ सुरक्षित रहेगा और जेमिनी मिलान के लिए गुणों को अंग्रेज़ी में सामान्यीकृत करेगा।',
    'report.voiceStart': 'वॉइस इनपुट',
    'report.voiceStop': 'सुनना बंद करें',
    'report.voiceListening': 'सुन रहा है...',
    'report.voiceUnsupported': 'इस ब्राउज़र में वॉइस इनपुट समर्थित नहीं है',
    'handover.ownerTitle': 'वन-टाइम हैंडओवर कोड और QR (केवल स्वामी के लिए)',
    'handover.generateCode': 'वन-टाइम हैंडओवर कोड बनाएं',
    'handover.regenerateCode': 'नया कोड बनाएं',
    'handover.ownerNotice':
      'केवल आपको दिखाई देता है। सामान प्राप्त करते समय ही यह कोड या QR खोजकर्ता या हब स्टाफ़ को दिखाएं।',
    'handover.expiresIn': 'समाप्ति समय',
    'handover.expired': 'कोड समाप्त हो गया — नया कोड बनाएं',
    'handover.copyCode': 'कोड कॉपी करें',
    'handover.copied': 'कॉपी किया गया',
    'handover.verifierTitle': 'स्वामी के हैंडओवर कोड से रिकवरी पुष्टि करें',
    'handover.verifierPlaceholder': '6-अक्षर का कोड दर्ज करें (जैसे ABC-123) या QR पेस्ट करें',
    'handover.verifyButton': 'सत्यापित करें और पुष्टि करें',
    'handover.verifiedSuccess': 'हैंडओवर कोड सर्वर पर सत्यापित — रिकवरी की पुष्टि हो गई।',
  },
  te: {
    'nav.dashboard': 'డాష్‌బోర్డ్',
    'nav.reportLost': 'పోయిన వస్తువు నివేదిక',
    'nav.reportFound': 'దొరికిన వస్తువు నివేదిక',
    'nav.myReports': 'నా నివేదికలు',
    'nav.matches': 'సంభావ్య సరిపోలికలు',
    'nav.claims': 'క్లెయిమ్‌లు & ధృవీకరణ',
    'nav.notifications': 'నోటిఫికేషన్‌లు',
    'nav.recovery': 'రికవరీ హబ్‌లు',
    'nav.signOut': 'సైన్ అవుట్',
    'nav.searchPlaceholder': 'నివేదికలను వెతకండి...',
    'nav.searchShortcut': 'వెతకడానికి / నొక్కండి',
    'header.reportLost': 'పోయినది నివేదించు',
    'header.reportFound': 'దొరికినది నివేదించు',
    'header.language': 'ఇంటర్‌ఫేస్ భాష',
    'dashboard.welcome': 'తిరిగి స్వాగతం',
    'dashboard.subtitleUser':
      'నిజమైన డేటాతో మీ కేసులు, AI సరిపోలికలు మరియు ధృవీకరించిన హ్యాండోవర్‌లను ట్రాక్ చేయండి.',
    'dashboard.subtitleStaff':
      'హబ్ స్టాఫ్ యాక్సెస్ సక్రియం — రికవరీ హబ్‌లు మరియు కోడ్-ధృవీకరించిన హ్యాండోవర్‌లను నిర్వహించండి.',
    'dashboard.kpiReports': 'నా నివేదికలు',
    'dashboard.kpiReportsSub': 'సక్రియ & ఆర్కైవ్ జాబితాలు',
    'dashboard.kpiMatches': 'సంభావ్య సరిపోలికలు',
    'dashboard.kpiMatchesSub': 'ఆధారాలతో కూడిన AI సరిపోలికలు',
    'dashboard.kpiClaims': 'పెండింగ్ క్లెయిమ్‌లు',
    'dashboard.kpiClaimsSub': 'సమాధానాలు లేదా సమీక్ష కోసం వేచి ఉంది',
    'dashboard.kpiUnread': 'చదవని నోటిఫికేషన్‌లు',
    'dashboard.kpiUnreadSub': 'డూప్లికేట్ లేని అలర్ట్‌లు',
    'dashboard.myCases': 'మీ కేసు పురోగతి',
    'dashboard.recentActivity': 'ఇటీవలి కార్యకలాపాలు',
    'dashboard.emptyTitle': 'ఇంకా నివేదికలు లేదా సరిపోలికలు లేవు',
    'dashboard.emptyDesc':
      'మీ వర్క్‌స్పేస్ నిజమైన డేటాతో మాత్రమే ప్రారంభమవుతుంది. జెమిని విశ్లేషణ కోసం పోయిన లేదా దొరికిన వస్తువును నివేదించండి.',
    'dashboard.emptyAction': 'మీ మొదటి వస్తువును నివేదించండి',
    'agent.title': 'డిటెక్టివ్ ఏజెంట్',
    'agent.connected': 'జెమిని కనెక్ట్ అయింది',
    'agent.setupRequired': 'జెమిని సెటప్ అవసరం',
    'agent.lastRun': 'చివరి రన్',
    'agent.neverRun': 'సిద్ధంగా ఉంది — ఇంకా రన్ నమోదు కాలేదు',
    'agent.stepAnalyze': 'విశ్లేషణ',
    'agent.stepRetrieve': 'సేకరణ',
    'agent.stepMatch': 'సరిపోలిక',
    'agent.stepVerify': 'ధృవీకరణ',
    'agent.statusIdle': 'తదుపరి నివేదిక కోసం సిద్ధంగా ఉంది',
    'checklist.title': 'ప్రారంభ చెక్‌లిస్ట్',
    'checklist.progress': 'పూర్తయింది',
    'checklist.stepReport': 'పోయిన లేదా దొరికిన వస్తువును నివేదించండి',
    'checklist.stepMatch': 'సంభావ్య సరిపోలికను సమీక్షించండి',
    'checklist.stepVerify': 'యాజమాన్య ధృవీకరణకు సమాధానం ఇవ్వండి',
    'checklist.stepHandover': 'ధృవీకరించిన హ్యాండోవర్ పూర్తి చేయండి',
    'stepper.reported': 'నివేదించబడింది',
    'stepper.matched': 'సరిపోలింది',
    'stepper.verifying': 'ధృవీకరణ',
    'stepper.handover': 'హ్యాండోవర్',
    'stepper.recovered': 'తిరిగి పొందబడింది',
    'stepper.closed': 'మూసివేయబడింది',
    'nearby.title': 'సమీపంలోని ఓపెన్ నివేదికలు',
    'nearby.subtitle': 'గోప్యత కోసం స్థానాలు ~1.1 కి.మీ పరిధికి పరిమితం చేయబడతాయి.',
    'nearby.mapFallbackNote':
      'Google Maps Map ID సెట్ చేయబడలేదు — అందుబాటులో ఉన్న జాబితా వీక్షణ చూపబడుతోంది.',
    'nearby.empty': 'ఇంకా ఓపెన్ నివేదికలు ఏవీ నమోదు కాలేదు.',
    'nearby.viewMap': 'మ్యాప్ వీక్షణ',
    'nearby.viewList': 'జాబితా వీక్షణ',
    'impact.title': 'ధృవీకరించబడిన రికవరీ ప్రభావం',
    'impact.recovered': 'తిరిగి పొందిన వస్తువులు',
    'impact.avgMatchTime': 'సగటు సరిపోలిక సమయం',
    'impact.passRate': 'ధృవీకరణ ఉత్తీర్ణత రేటు',
    'search.title': 'గ్లోబల్ నివేదిక శోధన',
    'search.inputPlaceholder': 'పేరు, బ్రాండ్, రంగు, ప్రాంతం లేదా లక్షణాలతో వెతకండి...',
    'search.categoryAll': 'అన్ని వర్గాలు',
    'search.dateAll': 'ఏ తేదీ అయినా',
    'search.date24h': 'గత 24 గంటలు',
    'search.date7d': 'గత 7 రోజులు',
    'search.date30d': 'గత 30 రోజులు',
    'search.statusAll': 'అన్ని స్థితులు',
    'search.noResults': 'మీ శోధన మరియు ఫిల్టర్‌లకు సరిపోయే నివేదికలు లేవు.',
    'search.close': 'శోధనను మూసివేయండి',
    'report.lostHeading': 'పోయిన వస్తువును నివేదించండి',
    'report.foundHeading': 'దొరికిన వస్తువును నివేదించండి',
    'report.inputLanguage': 'వివరణ & వాయిస్ ఇన్‌పుట్ భాష',
    'report.inputLanguageHint':
      'ఇంగ్లీష్, హిందీ లేదా తెలుగులో రాయండి లేదా మాట్లాడండి. మీ అసలు పాఠ్యం అలాగే ఉంచబడుతుంది మరియు జెమిని లక్షణాలను ఇంగ్లీష్‌లోకి సాధారణీకరిస్తుంది.',
    'report.voiceStart': 'వాయిస్ ఇన్‌పుట్',
    'report.voiceStop': 'వినడం ఆపండి',
    'report.voiceListening': 'వింటోంది...',
    'report.voiceUnsupported': 'ఈ బ్రౌజర్‌లో వాయిస్ ఇన్‌పుట్ అందుబాటులో లేదు',
    'handover.ownerTitle': 'వన్-టైమ్ హ్యాండోవర్ కోడ్ & QR (యజమానికి మాత్రమే)',
    'handover.generateCode': 'వన్-టైమ్ హ్యాండోవర్ కోడ్ రూపొందించండి',
    'handover.regenerateCode': 'కొత్త కోడ్ రూపొందించండి',
    'handover.ownerNotice':
      'మీకు మాత్రమే కనిపిస్తుంది. వస్తువును ప్రత్యక్షంగా స్వీకరించినప్పుడు మాత్రమే ఈ కోడ్ లేదా QR ను చూపండి.',
    'handover.expiresIn': 'గడువు ముగిసే సమయం',
    'handover.expired': 'కోడ్ గడువు ముగిసింది — కొత్త కోడ్ రూపొందించండి',
    'handover.copyCode': 'కోడ్ కాపీ చేయండి',
    'handover.copied': 'కాపీ చేయబడింది',
    'handover.verifierTitle': 'యజమాని హ్యాండోవర్ కోడ్‌తో రికవరీ నిర్ధారించండి',
    'handover.verifierPlaceholder': '6-అక్షరాల కోడ్ (ఉదా. ABC-123) లేదా QR పేస్ట్ చేయండి',
    'handover.verifyButton': 'ధృవీకరించి రికవరీ నిర్ధారించండి',
    'handover.verifiedSuccess': 'హ్యాండోవర్ కోడ్ సర్వర్‌లో ధృవీకరించబడింది — రికవరీ నిర్ధారించబడింది.',
  },
};

export function translate(lang: SupportedLanguage, key: TranslationKey): string {
  return TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.en[key] ?? key;
}

export function getSpeechLocale(lang: SupportedLanguage): string {
  return LANGUAGE_OPTIONS.find((l) => l.code === lang)?.speechLocale ?? 'en-US';
}
