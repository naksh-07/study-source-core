/**
 * Math Specialist Authoring Engine (`author_math_studylab.js`)
 * 
 * Domain configuration and thin wrapper around `shared_studylab_author.js`
 * for `math-apkg-author`.
 */

'use strict';

const {
    parseEvidenceInput,
    authorDomainProceduralContent,
    executeDomainSpecialistTask
} = require('./shared_studylab_author');

const DEFAULT_MATH_ERROR_MAP = {
    'prime_factorization': ['ERR_01', 'ERR_02', 'ERR_06'],
    'product_identity': ['ERR_01', 'ERR_03', 'ERR_05', 'ERR_06'],
    'remainder_rule': ['ERR_02', 'ERR_06', 'ERR_07'],
    'ratio_decomposition': ['ERR_03', 'ERR_06', 'ERR_08'],
    'nth_term_determination': ['ERR_OFF_BY_ONE', 'ERR_NEGATIVE_DIFFERENCE', 'ERR_ARITHMETIC'],
    'summation_series_ap': ['ERR_QUADRATIC_ROOT_SELECTION', 'ERR_SUMMATION_FACTOR', 'ERR_CALCULATION'],
    'arithmetic_progression': ['ERR_01', 'ERR_02', 'ERR_06']
};

const MATH_DOMAIN_CONFIG = {
    agentId: 'math-apkg-author',
    subject: 'Math',
    domain: 'Mathematics',
    sidecarDomain: 'Math',
    idPrefix: 'math-q-',
    defaultPatternId: 'pat-math-default',
    patternIdPrefix: 'sl.patterns.math',
    includeHintAliases: true,
    errorMap: DEFAULT_MATH_ERROR_MAP,
    defaultErrorCategories: ['ERR_01', 'ERR_06'],
    defaultRecognitionSignal: (parsed) => `प्रश्न में ${parsed.chapter || 'गणित'} के मूलभूत संबंधों एवं चरों की पहचान करें`,
    defaultExpectedMethod: 'मानक बीजगणितीय विश्लेषणात्मक संक्रिया विधि लागू करें',
    formatExpectedMethod: (_rawQ, pattern, parsed) =>
        pattern.governing_method || `मानक ${parsed.chapter || 'बीजगणितीय'} विश्लेषणात्मक संक्रिया विधि लागू करें`,
    defaultDecisionPoint: 'समस्या के प्रारूप के अनुसार उपयुक्त संक्रिया विधि का चयन करें',
    defaultTrap: 'गणना अथवा सूत्र प्रतिस्थापन में पदों एवं चिन्हों की त्रुटि',
    solutionHeader: 'चरणबद्ध समाधान',
    formatVerification: (answer) =>
        `उत्तर की पुष्टि: गणना मान ${answer} को मूल प्रतिबंधों में प्रतिस्थापित करने पर संबंध संतुष्ट होता है।`,
    getDefaultPrerequisite: (parsed) =>
        `math.${(parsed.chapter || 'general').toLowerCase().replace(/[^a-z0-9_]/g, '_')}.basics`,
    hintTemplates: {
        defaultTitle: 'गणितीय संक्रिया',
        defaultMethod: 'चरणबद्ध मानक विधि',
        defaultDeepStruct: 'मूलभूत अवधारणा',
        formatTier1: (title, deepStruct) => `संकल्पना एवं सिद्धांत: ${title} के अंतर्गत ${deepStruct} का स्मरण करें।`,
        formatTier2: (method) => `विधि एवं रणनीति: समस्या के समाधान हेतु ${method} का अनुप्रयोग करें।`,
        formatTier3: () => 'सेटअप एवं संक्रिया: अज्ञात राशि के लिए समीकरण स्थापित करें और मान प्रतिस्थापित कर गणना पूर्ण करें।'
    }
};

function parseMathEvidence(evidenceInput) {
    return parseEvidenceInput(evidenceInput, 'Math', 'Mathematics');
}

function authorMathProceduralContent(evidenceInput, options = {}) {
    return authorDomainProceduralContent(evidenceInput, MATH_DOMAIN_CONFIG, options);
}

async function executeMathSpecialistTask(task, context = {}) {
    return executeDomainSpecialistTask(MATH_DOMAIN_CONFIG, task, context);
}

module.exports = {
    DEFAULT_MATH_ERROR_MAP,
    parseMathEvidence,
    authorMathProceduralContent,
    executeMathSpecialistTask
};
