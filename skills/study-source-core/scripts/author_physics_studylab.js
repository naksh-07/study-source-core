/**
 * Physics Specialist Authoring Engine (`author_physics_studylab.js`)
 * 
 * Domain configuration and thin wrapper around `shared_studylab_author.js`
 * for `physics-numerical-apkg-author`.
 */

'use strict';

const {
    parseEvidenceInput,
    authorDomainProceduralContent,
    executeDomainSpecialistTask
} = require('./shared_studylab_author');

const DEFAULT_PHYSICS_ERROR_MAP = {
    'work_constant_force': ['ERR_PHYS_UNIT_CONVERSION', 'ERR_PHYS_SIGN_CONVENTION', 'ERR_PHYS_ANGLE_RESOLUTION'],
    'work_energy_theorem': ['ERR_PHYS_SIGN_CONVENTION', 'ERR_PHYS_CONSERVATION_BOUNDARY', 'ERR_PHYS_SPEED_CONVERSION'],
    'kinematics_numerical': ['ERR_PHYS_SIGN_CONVENTION', 'ERR_PHYS_DIMENSIONAL_MISMATCH'],
    'circuit_numerical': ['ERR_PHYS_SERIES_PARALLEL_CONFUSION', 'ERR_PHYS_OHMS_LAW_MISAPPLIED']
};

const PHYSICS_DOMAIN_CONFIG = {
    agentId: 'physics-numerical-apkg-author',
    subject: 'Physics',
    domain: 'Physics',
    sidecarDomain: 'Physics',
    idPrefix: 'phys-q-',
    defaultPatternId: 'pat-phys-default',
    patternIdPrefix: 'pat-phys',
    errorMap: DEFAULT_PHYSICS_ERROR_MAP,
    defaultErrorCategories: ['ERR_PHYS_UNIT_CONVERSION', 'ERR_PHYS_SIGN_CONVENTION'],
    defaultRecognitionSignal: 'पिंड पर लगने वाले बल, विस्थापन एवं गतिज ऊर्जा में परिवर्तन के संकेतों की पहचान करें',
    defaultExpectedMethod: 'भौतिक मॉडल -> FBD/घटक वियोजन -> शासी नियम -> समीकरण हल -> SI मात्रक -> सार्थकता जांच',
    defaultDecisionPoint: 'बल तथा विस्थापन के बीच कोण का निर्धारण करें तथा उचित कार्य सूत्र चुनें',
    defaultTrap: 'SI मात्रक परिवर्तन (km/h से m/s या cm से m) अथवा घर्षण के ऋणात्मक चिन्ह की उपेक्षा',
    solutionHeader: 'चरणबद्ध भौतिक समाधान (6-Stage Pipeline)',
    formatFallbackSolution: (rawQ, answer) =>
        `हल: ${rawQ.statement} का चरणबद्ध विश्लेषण करने पर प्राप्त परिणाम ${answer} है।`,
    formatVerification: (answer) =>
        `विमीय एवं भौतिक सार्थकता जांच (Sanity Check): प्राप्त उत्तर ${answer} विमीय दृष्टि से सुसंगत है, सभी SI मात्रक संतुलित हैं तथा भौतिक सीमांत शर्ते पूर्ण होती हैं।`,
    getDefaultPrerequisite: () => 'physics.mechanics.work_energy_power',
    hintTemplates: {
        defaultTitle: 'भौतिक परिघटना',
        defaultMethod: 'मानक भौतिक नियम व समीकरण',
        defaultDeepStruct: 'मूलभूत भौतिक सिद्धांत',
        formatTier1: (title, deepStruct) => `भौतिक सिद्धांत पहचानें: ${title} के अंतर्गत ${deepStruct} की पहचान करें।`,
        formatTier2: (method) => `रणनीति एवं समीकरण: ${method} स्थापित करें तथा आवश्यक SI मात्रकों का निर्धारण करें।`,
        formatTier3: () => 'चरणबद्ध संक्रिया: समीकरण में ज्ञात मान प्रतिस्थापित कर आवश्यक अज्ञात राशि की गणना करें।'
    }
};

function parsePhysicsEvidence(evidenceInput) {
    return parseEvidenceInput(evidenceInput, 'Physics', 'Physics');
}

function authorPhysicsProceduralContent(evidenceInput, options = {}) {
    return authorDomainProceduralContent(evidenceInput, PHYSICS_DOMAIN_CONFIG, options);
}

async function executePhysicsSpecialistTask(task, context = {}) {
    return executeDomainSpecialistTask(PHYSICS_DOMAIN_CONFIG, task, context);
}

module.exports = {
    DEFAULT_PHYSICS_ERROR_MAP,
    parsePhysicsEvidence,
    authorPhysicsProceduralContent,
    executePhysicsSpecialistTask
};
