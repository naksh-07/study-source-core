/**
 * Reasoning Specialist Authoring Engine (`author_reasoning_studylab.js`)
 * 
 * Domain configuration and thin wrapper around `shared_studylab_author.js`
 * for `reasoning-apkg-author`.
 */

'use strict';

const {
    parseEvidenceInput,
    normalizeRawSourceData,
    parseMarkdownEvidencePackText,
    buildProgressiveHintsForDomain,
    authorDomainProceduralContent,
    executeDomainSpecialistTask
} = require('./shared_studylab_author');

const DEFAULT_REAS_ERROR_MAP = {
    'syl_standard': ['ERR_02: INVALID_DEDUCTIVE_STEP', 'ERR_03: FALSE_PREMISE_ASSUMPTION', 'ERR_11: SYLLOGISM_MIDDLE_TERM_FALLACY'],
    'syl_either_or': ['ERR_06: POSSIBILITY_DEFINITE_CONFUSION', 'ERR_02: INVALID_DEDUCTIVE_STEP', 'ERR_11: SYLLOGISM_MIDDLE_TERM_FALLACY'],
    'seating_linear': ['ERR_01: MISSED_EXPLICIT_CONDITION', 'ERR_04: DIRECTION_FRAME_CONFUSION', 'ERR_07: PARITY_INTERVAL_MISCOUNT']
};

const REASONING_DOMAIN_CONFIG = {
    agentId: 'reasoning-apkg-author',
    subject: 'Reasoning',
    domain: 'Reasoning',
    sidecarDomain: 'Reasoning',
    idPrefix: 'reas-q-',
    defaultPatternId: 'pat-reas-default',
    patternIdPrefix: 'pat-reas',
    errorMap: DEFAULT_REAS_ERROR_MAP,
    defaultErrorCategories: ['ERR_02: INVALID_DEDUCTIVE_STEP', 'ERR_03: FALSE_PREMISE_ASSUMPTION'],
    resolveQuestionType: (rawQ) => {
        if (rawQ.raw_type === 'mcq' || (Array.isArray(rawQ.options) && rawQ.options.length > 0)) {
            return 'mcq';
        }
        return rawQ.raw_type === 'short_answer' ? 'short_answer' : 'numerical';
    },
    defaultRecognitionSignal: 'दिए गए कथनों, वेन आरेख अधिव्यापन अथवा निश्चित छोर बैठने की स्थिति के संकेतों की पहचान करें',
    defaultExpectedMethod: 'पैटर्न पहचान -> आरेख स्थापना -> शर्त वर्गीकरण -> निश्चित आधार बिंदु -> चरणबद्ध तार्किक निगमन -> भ्रम व सीमा जांच -> अंतिम निष्कर्ष व संगति पुष्टि',
    formatExpectedMethod: (_rawQ, pattern) => pattern.governing_method
        ? `7-Layer Cognitive Thinking Pipeline (पैटर्न पहचान व चरणबद्ध निगमन): ${pattern.governing_method}`
        : 'पैटर्न पहचान -> आरेख स्थापना -> शर्त वर्गीकरण -> निश्चित आधार बिंदु -> चरणबद्ध तार्किक निगमन -> भ्रम व सीमा जांच -> अंतिम निष्कर्ष व संगति पुष्टि',
    defaultDecisionPoint: 'समस्या का प्रकार पहचानें तथा न्यूनतम अधिव्यापन वेन आरेख या निश्चित छोर से शुरुआत करें',
    defaultTrap: 'वास्तविक दुनिया के ज्ञान को कथनों पर वरीयता देना या दिशा के भ्रम में बाएं-दाएं को उलट देना',
    solutionHeader: 'चरणबद्ध तार्किक समाधान (7-Layer Cognitive Thinking Pipeline)',
    formatFallbackSolution: (rawQ, answer) =>
        `तार्किक हल: ${rawQ.statement} का 7-स्तरीय तार्किक विश्लेषण करने पर प्राप्त मान्य निष्कर्ष ${answer} है।`,
    formatVerification: (answer, patternId) => {
        if (patternId.includes('seating')) {
            return `व्यवस्था सुसंगतता एवं प्रतिबंध जांच (Constraint Consistency & Arrangement Check): प्राप्त उत्तर ${answer} के साथ सभी स्थानों की व्यवस्था दिए गए प्रत्येक निश्चित एवं सापेक्ष प्रतिबंधों को पूर्णतः संतुष्ट करती है तथा किसी भी स्थिति में विरोधाभास नहीं है।`;
        }
        if (patternId.includes('either-or')) {
            return `पूरक युग्म वैधता एवं विकल्प जांच (Complementary Pair & Either-Or Check): दोनों निष्कर्ष व्यक्तिगत रूप से असत्य/संदिग्ध हैं, दोनों के Subject व Predicate समान हैं तथा वे Some + No का वैध पूरक युग्म बनाते हैं, अतः ${answer} तार्किक रूप से सिद्ध है।`;
        }
        return `तार्किक सुसंगतता एवं वेन आरेख जांच (Venn Minimal Overlap & Logical Consistency Check): न्यूनतम अधिव्यापन वेन आरेख के अनुसार प्राप्त निष्कर्ष ${answer} पूर्णतः तार्किक है, कोई अवैध नकारात्मक या अतिव्यापक निष्कर्ष नहीं लिया गया है तथा सभी दिए गए कथन संतुष्ट हैं।`;
    },
    getDefaultPrerequisite: () => 'reasoning-study',
    hintTemplates: {
        defaultTitle: 'तार्किक पहेली',
        defaultMethod: 'चरणबद्ध तार्किक निगमन व ग्रिड विधि',
        defaultDeepStruct: 'प्रतिबंध एवं सम्बन्ध विश्लेषण',
        formatTier1: (title, deepStruct) => `तार्किक सिद्धांत पहचानें: ${title} के अंतर्गत ${deepStruct} की पहचान करें।`,
        formatTier2: (method) => `रणनीति एवं संरचना: ${method} का प्रयोग कर ज्ञात प्रतिबंधों को आरेखित करें।`,
        formatTier3: () => 'चरणबद्ध निगमन: प्रतिबंधों की संगति जांचते हुए अमान्य विकल्पों को निरस्त करें।'
    }
};

function parseReasoningEvidence(evidenceInput) {
    return parseEvidenceInput(evidenceInput, 'Reasoning', 'Reasoning');
}

function buildReasoningProgressiveHints(prob, pattern, answer) {
    return buildProgressiveHintsForDomain(prob, pattern, answer, REASONING_DOMAIN_CONFIG);
}

function authorReasoningProceduralContent(evidenceInput, options = {}) {
    return authorDomainProceduralContent(evidenceInput, REASONING_DOMAIN_CONFIG, options);
}

async function executeReasoningSpecialistTask(task, context = {}) {
    return executeDomainSpecialistTask(REASONING_DOMAIN_CONFIG, task, context);
}

module.exports = {
    DEFAULT_REAS_ERROR_MAP,
    parseReasoningEvidence,
    normalizeRawSourceData,
    parseMarkdownEvidencePackText,
    buildReasoningProgressiveHints,
    authorReasoningProceduralContent,
    executeReasoningSpecialistTask
};
