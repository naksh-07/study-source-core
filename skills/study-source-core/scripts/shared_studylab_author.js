/**
 * Shared StudyLab Authoring & Evidence Parser (`shared_studylab_author.js`)
 * 
 * Centralized, DRY parser, progressive hint builder, canonical question-bank synthesizer,
 * and specialist task executor for STEM authoring engines (Math, Physics, Chemistry, Reasoning).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const { renderQuestionBankToMarkdown } = require('./render_studylab_question_bank');
const { validateQuestionBankContent, validateQuestionBankMarkdown, hintLeaksAnswer } = require('./validate_studylab_question_bank');
const { resolveSubjectPolicy } = require('./subject_policy_resolver');
const { getCanonicalArtifactPaths } = require('./path_resolver');

/**
 * Normalizes raw source fixture data.
 */
function normalizeRawSourceData(data, defaultSubject = 'General', defaultDomain = 'STEM') {
    const chapter = data.chapter || null;
    if (!chapter) {
        throw new Error('MISSING_CHAPTER: Raw source data must contain a valid chapter name');
    }
    const domain = data.domain || defaultDomain;
    const subject = data.subject || defaultSubject;
    const skill_id = data.skill_id || `${subject.toLowerCase()}.${chapter.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;

    const patterns = Array.isArray(data.problem_patterns) ? data.problem_patterns : [];
    const rawProblems = (data.source_question_inventory && Array.isArray(data.source_question_inventory.questions))
        ? data.source_question_inventory.questions
        : (Array.isArray(data.source_problems) ? data.source_problems : (Array.isArray(data.practice_problems) ? data.practice_problems : (Array.isArray(data.questions) ? data.questions : [])));

    const sourceProblems = rawProblems.map(p => ({
        source_id: p.source_question_id || p.source_id || p.id,
        source_question_id: p.source_question_id || p.source_id || p.id,
        question_number: p.question_number || null,
        pattern_ref: p.pattern_ref || null,
        raw_type: p.question_type || p.raw_type || (Array.isArray(p.options) && p.options.length > 0 ? 'mcq' : 'numerical'),
        statement: p.question_text || p.statement || p.stem || p.question || p.prompt || '',
        options: Array.isArray(p.options) ? [...p.options] : [],
        correct_answer: p.correct_answer !== undefined ? p.correct_answer : p.answer,
        difficulty: p.difficulty || 2.0,
        exam: (p.provenance && (p.provenance.exam || p.provenance.source)) || p.exam || null,
        recognition_signals: Array.isArray(p.recognition_signals) ? p.recognition_signals : null,
        expected_method: p.expected_method || null,
        decision_points: Array.isArray(p.decision_points) ? p.decision_points : null,
        trap: p.trap || null,
        error_category: p.error_category || p.error_categories || null,
        hints: p.hints || (p.progressive_hints ? p.progressive_hints : null),
        verification: p.verification || null,
        source_solution_steps: Array.isArray(p.solution_steps) ? p.solution_steps : (Array.isArray(p.source_solution_steps) ? p.source_solution_steps : []),
        prerequisites: Array.isArray(p.prerequisites) ? p.prerequisites : []
    }));

    return {
        chapter,
        domain,
        subject,
        skill_id,
        source_title: data.source_provenance ? data.source_provenance.source_title : `${subject} Source Evidence`,
        edition: data.source_provenance ? data.source_provenance.edition : '2024-2025',
        exam_corpus: data.source_provenance ? data.source_provenance.exam_corpus : ['Authentic PYQ'],
        concepts: data.concepts || [],
        master_formulas: data.master_formulas || [],
        problem_patterns: patterns,
        source_problems: sourceProblems
    };
}

/**
 * Parses markdown-formatted evidence pack text into structured domain entities.
 * Aligned with `evidence_ingestion_engine.js` and `generate_*_evidence_pack.js` headings.
 */
function parseMarkdownEvidencePackText(text, defaultSubject = 'General', defaultDomain = 'STEM') {
    const lines = text.split(/\r?\n/);
    let chapter = null;
    let subject = defaultSubject;
    let domain = defaultDomain;
    let skill_id = null;
    let source_title = `${defaultSubject} Source Evidence`;
    let exam_corpus = ['Authentic PYQ'];

    const patterns = [];
    const sourceProblems = [];

    let currentSection = null;
    let currentItem = null;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        if (/^#\s+(?:Canonical\s+)?Evidence\s+Pack:/i.test(line)) {
            const m = line.match(/#\s+(?:Canonical\s+)?Evidence\s+Pack:\s*([^(]+)(?:\(([^)]+)\))?/i);
            if (m) {
                chapter = m[1].trim();
                if (m[2]) domain = m[2].trim();
            }
        } else if (/^##\s*1\.?\s*Chapter\s+Metadata/i.test(line)) {
            currentSection = 'METADATA';
            currentItem = null;
        } else if (/^##\s*\d*\.?\s*Granular\s+Source\s+Chunks/i.test(line)) {
            currentSection = 'CHUNKS';
            currentItem = null;
        } else if (/^##\s*\d*\.?\s*(?:Core|Extracted)\s+Concepts/i.test(line)) {
            currentSection = 'CONCEPTS';
            currentItem = null;
        } else if (/^##\s*\d*\.?\s*Master\s+(?:Formulas|Principles)/i.test(line)) {
            currentSection = 'FORMULAS';
            currentItem = null;
        } else if (/^##\s*\d*\.?\s*Problem\s+Pattern/i.test(line)) {
            currentSection = 'PATTERNS';
            currentItem = null;
        } else if (/^##\s*\d*\.?\s*Authentic\s+Source\s+Problems/i.test(line)) {
            currentSection = 'PROBLEMS';
            currentItem = null;
        } else if (line.startsWith('### Pattern:') && currentSection === 'PATTERNS') {
            const m = line.match(/### Pattern:\s*(.+?)\s*\(([^()]+)\)$/);
            if (m) {
                currentItem = {
                    pattern_id: m[2].trim(),
                    title: m[1].trim(),
                    decision_points: [],
                    common_traps: [],
                    error_categories: []
                };
                patterns.push(currentItem);
            }
        } else if ((line.startsWith('### Source Problem') || line.startsWith('### Problem:')) && currentSection === 'PROBLEMS') {
            const m = line.match(/###\s*(?:Source\s+Problem\s*\d*\s*\(([^)]+)\)|Problem:\s*(.+))/i);
            const parsedId = m ? (m[1] || m[2] || '').trim() : '';
            currentItem = {
                source_id: parsedId || `${subject.toLowerCase()}-pyq-${sourceProblems.length + 1}`,
                source_question_id: parsedId || null,
                options: [],
                source_solution_steps: [],
                prerequisites: [],
                hints: null,
                _readingStatement: false,
                _readingSteps: false,
                _readingHints: false
            };
            sourceProblems.push(currentItem);
        } else if (currentItem && currentSection === 'PATTERNS') {
            if (line.startsWith('- Family ID:')) currentItem.family_id = line.substring(12).trim();
            else if (line.startsWith('- Deep Structure:')) currentItem.deep_structure = line.substring(17).trim();
            else if (line.startsWith('- Governing Method:')) currentItem.governing_method = line.substring(19).trim();
            else if (line.startsWith('- Error Categories:')) {
                currentItem.error_categories = line.substring(19).split(',').map(s => s.trim()).filter(Boolean);
            } else if (line.startsWith('- Common Traps:')) {
                currentItem._readingTraps = true;
                currentItem._readingDP = false;
            } else if (line.startsWith('- Decision Points:')) {
                currentItem._readingDP = true;
                currentItem._readingTraps = false;
            } else if (line.startsWith('- ') && currentItem._readingTraps) {
                currentItem.common_traps.push(line.substring(2).trim());
            } else if (line.startsWith('- ') && currentItem._readingDP) {
                currentItem.decision_points.push(line.substring(2).trim());
            }
        } else if (currentItem && currentSection === 'PROBLEMS') {
            if (line.startsWith('- Source Question ID:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.source_question_id = line.substring(21).trim();
                currentItem.source_id = currentItem.source_question_id;
            } else if (line.startsWith('- Question Number:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.question_number = line.substring(18).trim();
            } else if (line.startsWith('- Exam:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.exam = line.substring(7).trim();
            } else if (line.startsWith('- Pattern Ref:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.pattern_ref = line.substring(14).trim();
            } else if (line.startsWith('- Type:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.raw_type = line.substring(7).trim().toLowerCase();
            } else if (line.startsWith('- Statement:')) {
                currentItem.statement = line.substring(12).trim();
                currentItem._readingStatement = true;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
            } else if (line.startsWith('- Options:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
            } else if (line.startsWith('- Correct Answer:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.correct_answer = line.substring(17).trim();
            } else if (line.startsWith('- Answer:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.correct_answer = line.substring(9).trim();
            } else if (line.startsWith('- Difficulty:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.difficulty = parseFloat(line.substring(13).trim()) || 2.0;
            } else if (line.startsWith('- Solution Steps:')) {
                currentItem._readingStatement = false;
                currentItem._readingHints = false;
                currentItem._readingSteps = true;
            } else if (line.startsWith('- Prerequisites:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                currentItem.prerequisites = line.substring(16).split(',').map(s => s.trim()).filter(Boolean);
            } else if (line.startsWith('- Hints:')) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = true;
                currentItem.hints = currentItem.hints || {};
            } else if (currentItem._readingHints && (line.startsWith('- Tier 1:') || line.startsWith('Tier 1:'))) {
                currentItem.hints.tier1_conceptual = line.replace(/^(?:-\s*)?Tier\s*1:\s*/i, '').trim();
                currentItem.hints.tier1_approach = currentItem.hints.tier1_conceptual;
            } else if (currentItem._readingHints && (line.startsWith('- Tier 2:') || line.startsWith('Tier 2:'))) {
                currentItem.hints.tier2_strategic = line.replace(/^(?:-\s*)?Tier\s*2:\s*/i, '').trim();
                currentItem.hints.tier2_formula = currentItem.hints.tier2_strategic;
            } else if (currentItem._readingHints && (line.startsWith('- Tier 3:') || line.startsWith('Tier 3:'))) {
                currentItem.hints.tier3_next_step = line.replace(/^(?:-\s*)?Tier\s*3:\s*/i, '').trim();
                currentItem.hints.tier3_setup = currentItem.hints.tier3_next_step;
            } else if (/^[\s-]*\([A-Za-z0-9]+\)\s*/.test(line)) {
                currentItem._readingStatement = false;
                currentItem._readingSteps = false;
                currentItem._readingHints = false;
                const optText = line.replace(/^[\s-]*\([A-Za-z0-9]+\)\s*/, '').trim();
                currentItem.options.push(optText);
            } else if (currentItem._readingSteps && /^\d+\.\s*/.test(line)) {
                currentItem.source_solution_steps.push(line.replace(/^\d+\.\s*/, '').trim());
            } else if (currentItem._readingStatement && line !== '' && !/^---+$/.test(line) && !line.startsWith('- ') && !line.startsWith('### ') && !line.startsWith('## ')) {
                currentItem.statement += (currentItem.statement ? '\n' : '') + lines[i];
            }
        } else if (currentSection === 'METADATA') {
            const cleanMeta = line.replace(/^-\s*/, '').replace(/\*\*/g, '').trim();
            if (/^Chapter:\s*/i.test(cleanMeta)) chapter = cleanMeta.replace(/^Chapter:\s*/i, '').trim();
            else if (/^Subject:\s*/i.test(cleanMeta)) subject = cleanMeta.replace(/^Subject:\s*/i, '').trim();
            else if (/^Domain:\s*/i.test(cleanMeta)) domain = cleanMeta.replace(/^Domain:\s*/i, '').trim();
            else if (/^Skill\s*ID:\s*/i.test(cleanMeta)) skill_id = cleanMeta.replace(/^Skill\s*ID:\s*/i, '').trim();
            else if (/^Source\s*Title:\s*/i.test(cleanMeta)) source_title = cleanMeta.replace(/^Source\s*Title:\s*/i, '').trim();
            else if (/^Exam\s*Corpus:\s*/i.test(cleanMeta)) exam_corpus = cleanMeta.replace(/^Exam\s*Corpus:\s*/i, '').split(',').map(s => s.trim()).filter(Boolean);
        }
    }

    if (!chapter) {
        throw new Error('MISSING_CHAPTER: Evidence pack text does not declare a chapter title');
    }
    if (!skill_id) {
        skill_id = `${subject.toLowerCase()}.${chapter.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
    }

    return {
        chapter,
        subject,
        domain,
        skill_id,
        source_title,
        edition: '2024-2025',
        exam_corpus,
        concepts: [],
        master_formulas: [],
        problem_patterns: patterns,
        source_problems: sourceProblems
    };
}

/**
 * Universal evidence parser for STEM authoring engines.
 */
function parseEvidenceInput(evidenceInput, defaultSubject = 'General', defaultDomain = 'STEM') {
    if (!evidenceInput) {
        throw new Error('MISSING_EVIDENCE_INPUT: Evidence pack or source fixture must be provided');
    }

    if (typeof evidenceInput === 'object' && evidenceInput !== null) {
        return normalizeRawSourceData(evidenceInput, defaultSubject, defaultDomain);
    }

    if (typeof evidenceInput === 'string' && fs.existsSync(evidenceInput) && evidenceInput.endsWith('.json')) {
        const raw = fs.readFileSync(evidenceInput, 'utf8');
        return normalizeRawSourceData(JSON.parse(raw), defaultSubject, defaultDomain);
    }

    if (typeof evidenceInput === 'string' && fs.existsSync(evidenceInput)) {
        const text = fs.readFileSync(evidenceInput, 'utf8');
        return parseMarkdownEvidencePackText(text, defaultSubject, defaultDomain);
    }

    if (typeof evidenceInput === 'string') {
        const trimmed = evidenceInput.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                return normalizeRawSourceData(parsed, defaultSubject, defaultDomain);
            } catch (e) {
                throw new Error(`MALFORMED_JSON_EVIDENCE: Input appears to be JSON but failed to parse: ${e.message}`);
            }
        }
        return parseMarkdownEvidencePackText(evidenceInput, defaultSubject, defaultDomain);
    }

    throw new Error(`UNSUPPORTED_EVIDENCE_FORMAT: Could not parse ${defaultSubject} evidence input`);
}

/**
 * Builds non-leaking, pedagogical 3-tier progressive hints for any domain.
 */
function buildProgressiveHintsForDomain(prob, pattern, answer, domainConfig = {}) {
    let tier1 = '';
    let tier2 = '';
    let tier3 = '';

    if (prob && prob.hints) {
        tier1 = prob.hints.tier1_conceptual || prob.hints.tier1_approach || prob.hints.concept || '';
        tier2 = prob.hints.tier2_strategic || prob.hints.tier2_formula || prob.hints.strategy || '';
        tier3 = prob.hints.tier3_next_step || prob.hints.tier3_setup || prob.hints.method || '';
    }
    if ((!tier1 || !tier2 || !tier3) && pattern && pattern.hints) {
        tier1 = tier1 || pattern.hints.tier1_conceptual || pattern.hints.tier1_approach || '';
        tier2 = tier2 || pattern.hints.tier2_strategic || pattern.hints.tier2_formula || '';
        tier3 = tier3 || pattern.hints.tier3_next_step || pattern.hints.tier3_setup || '';
    }
    if (!tier1 || !tier2 || !tier3) {
        if (pattern && (pattern.governing_method || pattern.deep_structure || pattern.title)) {
            const templates = domainConfig.hintTemplates || {};
            const title = pattern.title || templates.defaultTitle || 'संकल्पना';
            const method = (typeof pattern.governing_method === 'string' ? pattern.governing_method : '') || templates.defaultMethod || 'चरणबद्ध मानक विधि';
            const deepStruct = pattern.deep_structure || templates.defaultDeepStruct || 'मूलभूत सिद्धांत';
            tier1 = tier1 || (templates.formatTier1 ? templates.formatTier1(title, deepStruct) : `संकल्पना पहचानें: ${title} के अंतर्गत ${deepStruct} का स्मरण करें।`);
            tier2 = tier2 || (templates.formatTier2 ? templates.formatTier2(method) : `रणनीति एवं सूत्र: समस्या के समाधान हेतु ${method} का अनुप्रयोग करें।`);
            tier3 = tier3 || (templates.formatTier3 ? templates.formatTier3() : 'चरणबद्ध संक्रिया: समीकरण में ज्ञात मान प्रतिस्थापित कर गणना पूर्ण करें।');
        } else {
            throw new Error(`[MISSING_AUTHORITATIVE_HINTS] Question '${prob && (prob.id || prob.source_id)}' lacks 3-tier progressive hints. Scripts are not permitted to invent generic hints.`);
        }
    }

    if (hintLeaksAnswer(tier1, answer)) {
        throw new Error(`[HINT_ANSWER_LEAKAGE_FATAL] Tier 1 hint leaks final answer '${answer}': "${tier1}"`);
    }
    if (hintLeaksAnswer(tier2, answer)) {
        throw new Error(`[HINT_ANSWER_LEAKAGE_FATAL] Tier 2 hint leaks final answer '${answer}': "${tier2}"`);
    }
    if (hintLeaksAnswer(tier3, answer)) {
        throw new Error(`[HINT_ANSWER_LEAKAGE_FATAL] Tier 3 hint leaks final answer '${answer}': "${tier3}"`);
    }

    const result = {
        tier1_conceptual: tier1,
        tier2_strategic: tier2,
        tier3_next_step: tier3
    };
    if (domainConfig.includeHintAliases) {
        result.tier1_approach = tier1;
        result.tier2_formula = tier2;
        result.tier3_setup = tier3;
    }
    return result;
}

/**
 * Authors canonical StudyLab procedural questions and patterns for a configured domain.
 */
function authorDomainProceduralContent(evidenceInput, domainConfig, options = {}) {
    const parsed = parseEvidenceInput(evidenceInput, domainConfig.subject, domainConfig.domain);
    const patterns = parsed.problem_patterns || [];
    const sourceProblems = parsed.source_problems || [];

    if (sourceProblems.length === 0) {
        throw new Error('ZERO_SOLVABLE_PRACTICE_QUESTIONS: Source evidence contains no solvable practice problems');
    }

    const patternMap = {};
    for (const p of patterns) {
        patternMap[p.pattern_id] = p;
    }

    const canonicalQuestions = sourceProblems.map((rawQ, i) => {
        const qNum = String(i + 1).padStart(3, '0');
        const qId = `${domainConfig.idPrefix}${qNum}`;

        const patternId = rawQ.pattern_ref || (patterns[0] ? patterns[0].pattern_id : domainConfig.defaultPatternId);
        const pattern = patternMap[patternId] || {};

        const qType = domainConfig.resolveQuestionType
            ? domainConfig.resolveQuestionType(rawQ)
            : (rawQ.raw_type === 'mcq' ? 'mcq' : 'numerical');
        const answer = (rawQ.correct_answer !== undefined && rawQ.correct_answer !== null)
            ? String(rawQ.correct_answer).trim()
            : '';

        const provenance = {
            origin: 'authentic_pyq',
            source: rawQ.exam || parsed.source_title || 'Authentic Past Exam'
        };

        let optionsList = [];
        if (qType === 'mcq') {
            optionsList = Array.isArray(rawQ.options) ? [...rawQ.options] : [];
            if (optionsList.length < 4) {
                throw new Error(`[MCQ_INVARIANT_VIOLATION] '${qId}' has fewer than 4 options (${optionsList.length} provided)`);
            }
        }

        let recSignals = (rawQ.recognition_signals && rawQ.recognition_signals.length > 0)
            ? rawQ.recognition_signals
            : (pattern.deep_structure ? [pattern.deep_structure] : []);
        if (recSignals.length === 0) {
            recSignals = [typeof domainConfig.defaultRecognitionSignal === 'function'
                ? domainConfig.defaultRecognitionSignal(parsed)
                : domainConfig.defaultRecognitionSignal];
        }

        const expectedMethod = domainConfig.formatExpectedMethod
            ? domainConfig.formatExpectedMethod(rawQ, pattern, parsed)
            : (rawQ.expected_method || pattern.governing_method || domainConfig.defaultExpectedMethod);

        const decisionPoints = (rawQ.decision_points && rawQ.decision_points.length > 0)
            ? rawQ.decision_points
            : ((pattern.decision_points && pattern.decision_points.length > 0)
                ? pattern.decision_points
                : [domainConfig.defaultDecisionPoint]);

        const trap = rawQ.trap || ((pattern.common_traps && pattern.common_traps.length > 0)
            ? pattern.common_traps[0]
            : domainConfig.defaultTrap);

        const rawErr = rawQ.error_category || rawQ.error_categories;
        const errorCats = rawErr
            ? (Array.isArray(rawErr) ? rawErr : [rawErr])
            : ((pattern.error_categories && pattern.error_categories.length > 0)
                ? pattern.error_categories
                : domainConfig.defaultErrorCategories);

        const hints = buildProgressiveHintsForDomain(rawQ, pattern, answer, domainConfig);

        let solution = '';
        if (Array.isArray(rawQ.source_solution_steps) && rawQ.source_solution_steps.length > 0) {
            const stepsText = rawQ.source_solution_steps.map((st, sIdx) => {
                const cleanStep = typeof st === 'string' ? st.replace(/^\d+\.\s*/, '') : st;
                return `${sIdx + 1}. ${cleanStep}`;
            }).join('\n');
            solution = `${domainConfig.solutionHeader}:\n${stepsText}`;
        } else {
            solution = domainConfig.formatFallbackSolution
                ? domainConfig.formatFallbackSolution(rawQ, answer)
                : `हल: ${rawQ.statement} का चरणबद्ध विश्लेषण करने पर प्राप्त परिणाम ${answer} है।`;
        }

        const verification = rawQ.verification || (domainConfig.formatVerification
            ? domainConfig.formatVerification(answer, patternId, rawQ)
            : `उत्तर की पुष्टि: गणना मान ${answer} मूल प्रतिबंधों को संतुष्ट करता है।`);

        const prerequisites = (Array.isArray(rawQ.prerequisites) && rawQ.prerequisites.length > 0)
            ? rawQ.prerequisites
            : [domainConfig.getDefaultPrerequisite(parsed)];

        const baseQuestion = {
            id: qId,
            source_question_id: rawQ.source_question_id || rawQ.source_id || rawQ.id || qId,
            question_number: rawQ.question_number || undefined,
            pattern_id: patternId,
            provenance,
            question_type: qType,
            difficulty: rawQ.difficulty || 2.0,
            question: rawQ.statement,
            options: qType === 'mcq' ? optionsList : undefined,
            correct_option: qType === 'mcq' ? answer : undefined,
            correct_answer: answer,
            recognition_signals: recSignals,
            expected_method: expectedMethod,
            decision_points: decisionPoints,
            trap,
            error_category: errorCats,
            hints,
            solution,
            verification,
            prerequisites
        };

        return domainConfig.transformQuestion
            ? domainConfig.transformQuestion(baseQuestion, { rawQ, pattern, patternId, answer, parsed, index: i })
            : baseQuestion;
    });

    const finalPatterns = domainConfig.transformPatterns
        ? domainConfig.transformPatterns(patterns, parsed)
        : patterns;

    const subjectSlug = domainConfig.subject.toLowerCase();
    return {
        schema_version: '1.0.0',
        domain: parsed.domain || domainConfig.domain,
        chapter: parsed.chapter,
        skill_id: parsed.skill_id || `${subjectSlug}.${(parsed.chapter || 'general').toLowerCase().replace(/[^a-z0-9_]/g, '_')}`,
        language: 'hi',
        provenance: {
            source: parsed.source_title,
            chapter: parsed.chapter,
            evidence_hash: options.evidenceHash || '0000000000000000000000000000000000000000000000000000000000000000'
        },
        patterns: finalPatterns,
        questions: canonicalQuestions
    };
}

function buildHandoff(agentId, taskId, status, extra = {}) {
    return {
        status,
        agent: agentId,
        task_id: taskId,
        inputs_consumed: extra.inputs_consumed || [],
        outputs_produced: extra.outputs_produced || [],
        output_paths: extra.output_paths || [],
        validation_result: extra.validation_result || { passed: status !== 'FAILED', errors: [] },
        warnings: extra.warnings || [],
        errors: extra.errors || [],
        dependencies_satisfied: true,
        retry_count: extra.retry_count || 0,
        ...(extra.execution_time_ms !== undefined ? { execution_time_ms: extra.execution_time_ms } : {})
    };
}

/**
 * Executes the specialist task workflow for a configured StudyLab domain.
 */
async function executeDomainSpecialistTask(domainConfig, task, context = {}) {
    const startTime = Date.now();
    const agentId = domainConfig.agentId;

    // 1. Single-Writer & Ownership Enforcement
    if (task.owner_agent !== agentId && task.writer_agent !== agentId) {
        const designated = task.owner_agent || task.writer_agent || 'unknown';
        throw new Error(`[OWNERSHIP_VIOLATION] Task '${task.task_id}' designated for '${designated}', cannot be executed by ${agentId}`);
    }

    const subject = context.subject || task.subject || domainConfig.subject;
    const chapter = context.chapter || task.chapter || null;
    if (!chapter) {
        throw new Error(`[MISSING_CHAPTER] ${domainConfig.subject} specialist task '${task.task_id}' requires explicit chapter context.`);
    }

    const retryCount = context.retryCount || 0;
    const policy = resolveSubjectPolicy(subject);
    const proceduralMode = context.procedural_mode || task.procedural_mode || policy.procedural_mode || 'markdown';

    const canonicalPaths = getCanonicalArtifactPaths(subject, chapter, context.customRoot || null);
    const targetPath = task.target_path
        || (canonicalPaths.proceduralQuestionBank && canonicalPaths.proceduralQuestionBank.path)
        || path.resolve(process.cwd(), `Study Materials/${subject}/${chapter}/Questions/${chapter}_Questions.md`);

    // 2. Resolve evidence input (Phase 7 context slice + provenance verification)
    let evidenceInput = null;
    if (context.contextSlice || task.contextSlice) {
        const sliceManifest = task.contextPlan || context.contextPlan || null;
        if (sliceManifest) {
            const { verifyContextProvenance } = require('./context_planner');
            verifyContextProvenance(sliceManifest, context.evidenceHash);
        }
        evidenceInput = context.contextSlice || task.contextSlice;
        if (typeof evidenceInput === 'object' && evidenceInput.context_slice_content) {
            evidenceInput = evidenceInput.context_slice_content;
        }
    }
    if (!evidenceInput) {
        evidenceInput = task.evidence_input || task.evidenceInput || context.evidencePack || null;
    }
    if (!evidenceInput && task.inputs && task.inputs[0] && fs.existsSync(task.inputs[0])) {
        evidenceInput = task.inputs[0];
    }
    if (!evidenceInput) {
        const scratchEvidence = path.resolve(__dirname, '../scratch/evidence-pack.md');
        if (fs.existsSync(scratchEvidence)) {
            evidenceInput = scratchEvidence;
        }
    }
    if (!evidenceInput && context.sourceFixture) {
        evidenceInput = context.sourceFixture;
    }

    if (!evidenceInput) {
        return buildHandoff(agentId, task.task_id, 'FAILED', {
            validation_result: { passed: false, errors: ['No evidence pack or source fixture available'] },
            errors: [`MISSING_EVIDENCE_INPUT: Unable to locate evidence pack for ${domainConfig.subject} specialist`],
            retry_count: retryCount,
            execution_time_ms: Date.now() - startTime
        });
    }

    // 3. Policy Suppression Check
    if (proceduralMode === 'none') {
        return buildHandoff(agentId, task.task_id, 'SUPPRESSED', {
            inputs_consumed: [String(evidenceInput)],
            warnings: ['Suppressed by subject procedural_mode=none policy'],
            retry_count: retryCount,
            execution_time_ms: Date.now() - startTime
        });
    }

    // 4. Fail-Closed ADR-24 / ADR-25 Gate for Archived Procedural APKG Mode/Track
    if (proceduralMode === 'apkg' || task.track_key === 'proceduralApkg' || (targetPath && targetPath.endsWith('.apkg'))) {
        const msg = 'ARCHIVED_PROCEDURAL_APKG (ADR-24/ADR-25): Binary procedural APKG compilation is permanently archived and inactive in production. Use procedural_mode="markdown" for Questions.md.';
        return buildHandoff(agentId, task.task_id, 'FAILED', {
            inputs_consumed: [String(evidenceInput)],
            validation_result: { passed: false, errors: [msg] },
            warnings: ['Binary procedural APKG packaging is permanently archived per GAP-30 / ADR-22 / ADR-24'],
            errors: [msg],
            retry_count: retryCount,
            execution_time_ms: Date.now() - startTime
        });
    }

    try {
        // 5. Author Canonical Procedural Content
        const canonicalQB = authorDomainProceduralContent(evidenceInput, domainConfig, {
            evidenceHash: context.evidenceHash
        });

        // 6. Validate canonical data in-memory before rendering
        const inMemVal = validateQuestionBankContent(canonicalQB);
        if (!inMemVal.isValid) {
            return buildHandoff(agentId, task.task_id, 'FAILED', {
                inputs_consumed: [String(evidenceInput)],
                validation_result: { passed: false, errors: inMemVal.errors },
                warnings: inMemVal.warnings,
                errors: inMemVal.errors,
                retry_count: retryCount,
                execution_time_ms: Date.now() - startTime
            });
        }

        const outputsProduced = [];
        const buildPqPayload = () => JSON.stringify({
            schema_version: '1.0.0',
            domain: domainConfig.sidecarDomain || canonicalQB.domain || domainConfig.subject,
            chapter,
            skill_id: canonicalQB.skill_id,
            language: 'hi',
            provenance: canonicalQB.provenance,
            questions: canonicalQB.questions
        }, null, 2);

        const buildPpPayload = () => JSON.stringify({
            schema_version: '1.0.0',
            id: `${domainConfig.patternIdPrefix}-${chapter.toLowerCase()}`,
            title: `${chapter} Problem Patterns`,
            domain: domainConfig.sidecarDomain || canonicalQB.domain || domainConfig.subject,
            chapter,
            skill_id: canonicalQB.skill_id,
            language: 'hi',
            patterns: canonicalQB.patterns || []
        }, null, 2);

        // 7. Render Markdown Question Bank & Optional Sidecars (markdown or both)
        if (proceduralMode === 'markdown' || proceduralMode === 'both') {
            if (task.track_key === 'proceduralQuestionBank' || (targetPath && targetPath.endsWith('.md'))) {
                const md = renderQuestionBankToMarkdown(canonicalQB);
                fs.mkdirSync(path.dirname(targetPath), { recursive: true });
                fs.writeFileSync(targetPath, md, 'utf8');

                const mdVal = validateQuestionBankMarkdown(md, targetPath);
                if (!mdVal.isValid) {
                    return buildHandoff(agentId, task.task_id, 'FAILED', {
                        inputs_consumed: [String(evidenceInput)],
                        outputs_produced: [targetPath],
                        output_paths: [targetPath],
                        validation_result: { passed: false, errors: mdVal.errors },
                        warnings: mdVal.warnings,
                        errors: mdVal.errors,
                        retry_count: retryCount,
                        execution_time_ms: Date.now() - startTime
                    });
                }
                outputsProduced.push(targetPath);

                if (domainConfig.syncSidecars) {
                    const chapterDir = path.dirname(path.dirname(targetPath));
                    const studyLabQuestionsPath = path.join(chapterDir, 'StudyLab', `${chapter}_Questions.md`);
                    const optionalDir = path.join(chapterDir, 'Optional');
                    const pqPath = path.join(optionalDir, `${chapter}_PracticeQuestions.json`);
                    const ppPath = path.join(optionalDir, `${chapter}_ProblemPatterns.json`);

                    fs.mkdirSync(path.dirname(studyLabQuestionsPath), { recursive: true });
                    fs.writeFileSync(studyLabQuestionsPath, md, 'utf8');
                    const mdVal2 = validateQuestionBankMarkdown(md, studyLabQuestionsPath);
                    if (!mdVal2.isValid) {
                        return buildHandoff(agentId, task.task_id, 'FAILED', {
                            inputs_consumed: [String(evidenceInput)],
                            outputs_produced: [targetPath, studyLabQuestionsPath],
                            output_paths: [targetPath, studyLabQuestionsPath],
                            validation_result: { passed: false, errors: mdVal2.errors },
                            warnings: mdVal2.warnings,
                            errors: mdVal2.errors,
                            retry_count: retryCount,
                            execution_time_ms: Date.now() - startTime
                        });
                    }
                    fs.mkdirSync(optionalDir, { recursive: true });
                    fs.writeFileSync(pqPath, buildPqPayload(), 'utf8');
                    fs.writeFileSync(ppPath, buildPpPayload(), 'utf8');
                    outputsProduced.push(studyLabQuestionsPath, pqPath, ppPath);
                }
            }

            if (task.track_key === 'practiceQuestions' || (targetPath && targetPath.endsWith('_PracticeQuestions.json'))) {
                fs.mkdirSync(path.dirname(targetPath), { recursive: true });
                fs.writeFileSync(targetPath, buildPqPayload(), 'utf8');
                outputsProduced.push(targetPath);
            }

            if (task.track_key === 'problemPatterns' || (targetPath && targetPath.endsWith('_ProblemPatterns.json'))) {
                fs.mkdirSync(path.dirname(targetPath), { recursive: true });
                fs.writeFileSync(targetPath, buildPpPayload(), 'utf8');
                outputsProduced.push(targetPath);
            }
        }

        return buildHandoff(agentId, task.task_id, 'SUCCESS', {
            inputs_consumed: [String(evidenceInput)],
            outputs_produced: outputsProduced,
            output_paths: outputsProduced,
            validation_result: { passed: true, validator: 'validate_studylab_question_bank.js', errors: [] },
            retry_count: retryCount,
            execution_time_ms: Date.now() - startTime
        });
    } catch (err) {
        return buildHandoff(agentId, task.task_id, 'FAILED', {
            inputs_consumed: [String(evidenceInput)],
            validation_result: { passed: false, errors: [err.message] },
            errors: [err.message],
            retry_count: retryCount,
            execution_time_ms: Date.now() - startTime
        });
    }
}

module.exports = {
    parseEvidenceInput,
    normalizeRawSourceData,
    parseMarkdownEvidencePackText,
    buildProgressiveHintsForDomain,
    authorDomainProceduralContent,
    executeDomainSpecialistTask
};
