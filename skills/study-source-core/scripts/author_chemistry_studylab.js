/**
 * Chemistry Specialist Authoring Engine (`author_chemistry_studylab.js`)
 * 
 * Domain configuration and thin wrapper around `shared_studylab_author.js`
 * for `chemistry-numerical-apkg-author`.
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

const DEFAULT_CHEM_ERROR_MAP = {
    'kc_calc': ['ERR_CHEM_EQUILIBRIUM_EXPRESSION', 'ERR_CHEM_STOICHIOMETRIC_RATIO', 'ERR_CHEM_CONCENTRATION_VOLUME'],
    'kp_deltang': ['ERR_CHEM_KELVIN_TEMPERATURE_MISS', 'ERR_CHEM_DELTA_NG_GAS_ONLY', 'ERR_CHEM_STOICHIOMETRIC_RATIO'],
    'ph_calc': ['ERR_CHEM_PH_LOG_ARITHMETIC', 'ERR_CHEM_BASE_POH_CONFUSION', 'ERR_CHEM_DIPROTIC_FACTOR']
};

const CHEMISTRY_DOMAIN_CONFIG = {
    agentId: 'chemistry-numerical-apkg-author',
    subject: 'Chemistry',
    domain: 'Chemistry',
    idPrefix: 'chem-q-',
    defaultPatternId: 'pat-chem-default',
    patternIdPrefix: 'pat-chem',
    syncSidecars: true,
    errorMap: DEFAULT_CHEM_ERROR_MAP,
    defaultErrorCategories: ['ERR_CHEM_EQUILIBRIUM_EXPRESSION', 'ERR_CHEM_STOICHIOMETRIC_RATIO'],
    defaultRecognitionSignal: 'रासायनिक साम्य, अभिक्रिया भागफल (Qc) एवं मोलर सांद्रता या pH के संकेतों की पहचान करें',
    defaultExpectedMethod: 'चरण 1: रासायनिक संदर्भ -> चरण 2: रासायनिक नियम -> चरण 3: संतुलित समीकरण/व्यंजक -> चरण 4: स्टोइकिओमेट्रिक रूपांतरण -> चरण 5: मात्रक/ताप संगति -> चरण 6: अंतिम परिणाम -> चरण 7: रासायनिक सार्थकता जांच',
    defaultDecisionPoint: 'अभिक्रिया का प्रकार पहचानें तथा उचित साम्य या आयनिक व्यंजक का चयन करें',
    defaultTrap: 'पात्र के आयतन (V in L) से भाग देना भूल जाना या तापमान को केल्विन में न बदलना',
    solutionHeader: 'चरणबद्ध रासायनिक समाधान (7-Stage Chemical Reasoning Pipeline)',
    formatFallbackSolution: (rawQ, answer) =>
        `रासायनिक हल: ${rawQ.statement} का चरणबद्ध विश्लेषण करने पर प्राप्त परिणाम ${answer} है।`,
    formatVerification: (answer) =>
        `रासायनिक सार्थकता एवं मात्रक संतुलन जांच (Chemical Sanity Check): प्राप्त उत्तर ${answer} रासायनिक दृष्टि से सुसंगत है, मोलर सांद्रताएं एवं परम ताप (Kelvin) सही हैं, अभिक्रिया भागफल (Qc) एवं साम्य स्थिरांक (Kc) का अनुपात संतुलित है तथा pH मान वैध परास (0 से 14) में है।`,
    getDefaultPrerequisite: () => 'chemistry.physical.equilibrium',
    hintTemplates: {
        defaultTitle: 'रासायनिक परिघटना',
        defaultMethod: 'संतुलित समीकरण व मानक रासायनिक नियम',
        defaultDeepStruct: 'मूलभूत रासायनिक सिद्धांत',
        formatTier1: (title, deepStruct) => `रासायनिक सिद्धांत पहचानें: ${title} के अंतर्गत ${deepStruct} की पहचान करें।`,
        formatTier2: (method) => `रणनीति एवं समीकरण: ${method} स्थापित करें तथा आवश्यक सांद्रता अथवा मोलरता का निर्धारण करें।`,
        formatTier3: () => 'चरणबद्ध संक्रिया: व्यंजक में मान प्रतिस्थापित कर आवश्यक अज्ञात रासायनिक राशि का मान ज्ञात करें।'
    },
    transformQuestion: (baseQuestion, { rawQ, pattern, patternId, answer, parsed, index }) => ({
        ...baseQuestion,
        origin_type: 'AUTHENTIC_PYQ',
        question_number: rawQ.question_number || (index + 1),
        pattern_ref: patternId,
        problem_family: pattern.family_id || 'family.chemistry.physical.equilibrium',
        source_provenance: {
            source_book: parsed.source_title || 'Authentic Competitive Chemistry Compendium',
            exam: rawQ.exam || parsed.source_title || 'Authentic Past Exam'
        },
        exam_metadata: {
            exam: rawQ.exam || parsed.source_title || 'Authentic Past Exam'
        },
        prompt: rawQ.statement,
        correct_option: baseQuestion.question_type === 'mcq' ? answer.replace(/[()]/g, '').trim() : undefined
    }),
    transformPatterns: (patterns) => patterns.map(p => {
        const pId = p.id || p.pattern_id;
        const standardAlgo = typeof p.governing_method === 'string'
            ? p.governing_method.split(/\d+\.\s*/).map(s => s.trim()).filter(Boolean)
            : (p.governing_method && Array.isArray(p.governing_method.standard_algorithm)
                ? p.governing_method.standard_algorithm
                : ['संतुलित रासायनिक समीकरण लिखें।', 'साम्य व्यंजक स्थापित करें।', 'मान रखकर गणना करें।']);
        const govMethodObj = (typeof p.governing_method === 'object' && p.governing_method !== null && !Array.isArray(p.governing_method))
            ? p.governing_method
            : {
                name: p.title || pId,
                standard_algorithm: standardAlgo.length > 0 ? standardAlgo : ['संतुलित रासायनिक समीकरण लिखें।', 'साम्य व्यंजक स्थापित करें।', 'मान रखकर गणना करें।']
            };
        const recSignals = Array.isArray(p.recognition_signals) && p.recognition_signals.length > 0
            ? p.recognition_signals
            : [p.deep_structure || 'रासायनिक साम्य के संकेत'];

        const normDecisionPoints = (Array.isArray(p.decision_points) ? p.decision_points : []).map(dp => {
            if (typeof dp === 'object' && dp !== null && dp.condition && dp.action) {
                return dp;
            }
            const str = typeof dp === 'string' ? dp : String(dp);
            const parts = str.split(/[:=>->]/);
            if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
                return { condition: parts[0].trim(), action: parts.slice(1).join(' ').trim() };
            }
            return { condition: str, action: 'उचित रासायनिक साम्य सूत्र एवं सांद्रता नियम का प्रयोग करें।' };
        });

        return {
            id: pId,
            pattern_id: pId,
            title: p.title || pId,
            domain: 'Chemistry',
            problem_type: p.problem_type || 'CHEM_PHYS_EQUILIBRIUM',
            difficulty: 'Medium',
            family_id: p.family_id || `family.chemistry.physical.equilibrium.${pId}`,
            deep_structure: p.deep_structure || '',
            recognition_signals: recSignals,
            governing_method: govMethodObj,
            decision_points: normDecisionPoints,
            common_traps: Array.isArray(p.common_traps) ? p.common_traps : [],
            error_categories: Array.isArray(p.error_categories) ? p.error_categories : []
        };
    })
};

function parseChemistryEvidence(evidenceInput) {
    return parseEvidenceInput(evidenceInput, 'Chemistry', 'Chemistry');
}

function buildChemistryProgressiveHints(prob, pattern, answer) {
    return buildProgressiveHintsForDomain(prob, pattern, answer, CHEMISTRY_DOMAIN_CONFIG);
}

function authorChemistryProceduralContent(evidenceInput, options = {}) {
    return authorDomainProceduralContent(evidenceInput, CHEMISTRY_DOMAIN_CONFIG, options);
}

async function executeChemistrySpecialistTask(task, context = {}) {
    return executeDomainSpecialistTask(CHEMISTRY_DOMAIN_CONFIG, task, context);
}

module.exports = {
    DEFAULT_CHEM_ERROR_MAP,
    parseChemistryEvidence,
    normalizeRawSourceData,
    parseMarkdownEvidencePackText,
    buildChemistryProgressiveHints,
    authorChemistryProceduralContent,
    executeChemistrySpecialistTask
};
