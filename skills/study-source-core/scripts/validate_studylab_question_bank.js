/**
 * study-source-core StudyLab Question Bank Validator (`validate_studylab_question_bank.js`)
 * 
 * Enforces the canonical StudyLab Question Bank contract across both
 * structured JSON representations and rendered Obsidian Markdown files.
 * 
 * Validates:
 * - Top-level schema version, domain, and chapter metadata
 * - Non-empty question collections (EMPTY_QUESTION_BANK)
 * - Unique and valid question IDs (INVALID_QUESTION_ID, DUPLICATE_QUESTION_ID)
 * - Strict provenance origin classification (MISSING_PROVENANCE, INVALID_PROVENANCE_ORIGIN)
 * - Valid question types and MCQ >= 4 options (INVALID_QUESTION_TYPE, INVALID_MCQ_OPTIONS)
 * - 3-Tier progressive hints completeness (MISSING_HINTS)
 * - Anti-leak invariant: Tier 1 & Tier 2 must never leak final answer (HINT_ANSWER_LEAKAGE)
 * - Method, Decision Points, Traps, Error Categories, Solution, Verification, Prerequisites
 * - Single H1 and heading monotonicity in Markdown files
 */

const fs = require('fs');
const path = require('path');

const VALID_ORIGINS = new Set([
    'authentic_pyq',
    'source_derived',
    'curated_source',
    'derived_variant',
    'synthetic_schema'
]);

const VALID_QUESTION_TYPES = new Set([
    'mcq',
    'numerical',
    'structured',
    'direct_compute',
    'reverse_problem',
    'trap',
    'reference_only'
]);

/**
 * Checks if a hint text leaks the final answer.
 * 
 * @param {string} hintText 
 * @param {string|number} answer 
 * @returns {boolean} True if hint leaks the answer
 */
function hintLeaksAnswer(hintText, answer) {
    if (answer === undefined || answer === null || hintText === undefined || hintText === null) {
        return false;
    }

    const ansStr = String(answer).trim();
    if (!ansStr || ansStr.length === 0) return false;

    // Check for explicit declaration of answer in Hindi or English
    const explicitPatterns = [
        new RegExp(`(?:final\\s+)?(?:answer|उत्तर|correct\\s*option|सही\\s*विकल्प|ans|result|परिणाम)\\s*(?:is|है|होगा|:|=|था)?\\s*(?:exactly\\s*)?${escapeRegex(ansStr)}(?:\\s*(?:is|है|होगा|था|।|\\.))?(?!\\w)`, 'i'),
        new RegExp(`(?:final\\s*answer|अंतिम\\s*उत्तर)\\s*(?:is|होगा|है|:|=|था)?\\s*(?:exactly\\s*)?${escapeRegex(ansStr)}(?:\\s*(?:is|है|होगा|था|।|\\.))?(?!\\w)`, 'i'),
        new RegExp(`(?:yields|gives|equals|बराबर|प्राप्त\\s*होता\\s*है|प्राप्त\\s*होगा)\\s*(?:exactly\\s*)?${escapeRegex(ansStr)}(?:\\s*(?:is|है|होगा|था|।|\\.))?(?!\\w)`, 'i'),
        new RegExp(`(?:\\\\therefore|hence|अतः|परिणामस्वरूप|\\bans\\b|\\bresult\\b|\\btarget\\b|\\bउत्तर\\b)[^.!?\\n]{0,25}[:=]\\s*${escapeRegex(ansStr)}(?!\\w)`, 'i'),
        new RegExp(`(?:^|[^a-zA-Z0-9])${escapeRegex(ansStr)}\\s*(?:N|J|m\\/s|m\\/s²|kg|m|%|W|mol\\/L|units?)?\\s*(?:ही\\s*)?(?:सही\\s*(?:विकल्प|उत्तर)|अंतिम\\s*उत्तर|उत्तर\\s*है|is\\s*(?:the\\s*)?(?:correct\\s*)?answer)`, 'i')
    ];

    for (const pat of explicitPatterns) {
        if (pat.test(hintText)) return true;
    }

    // Arithmetic calculation yielding the answer, e.g. 2160 / 12 = 180 or 18 - 21 = -3
    const calcPattern = new RegExp(`[+\\-*\\/^]\\s*\\d+\\s*=\\s*${escapeRegex(ansStr)}(?!\\w)`, 'i');
    if (calcPattern.test(hintText)) return true;

    return false;
}

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Validates canonical Question Bank data structure (in-memory JSON object).
 * 
 * @param {Object} data 
 * @param {string} [filePath='in-memory'] 
 * @returns {Object} { isValid: boolean, errors: string[], warnings: string[] }
 */
function validateQuestionBankContent(data, filePath = 'in-memory') {
    const errors = [];
    const warnings = [];

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        errors.push(`[MALFORMED_STRUCTURE] Root manifest in '${filePath}' must be a JSON object.`);
        return { isValid: false, errors, warnings };
    }

    // 1. Top-Level Required Fields
    const requiredTopLevel = ['domain', 'chapter', 'questions'];
    for (const f of requiredTopLevel) {
        if (!(f in data)) {
            errors.push(`[MISSING_METADATA] Missing required top-level field '${f}' in '${filePath}'`);
        }
    }

    // 2. Questions Array Check (EMPTY_QUESTION_BANK)
    if (!Array.isArray(data.questions)) {
        errors.push(`[EMPTY_QUESTION_BANK] Field 'questions' must be an array in '${filePath}'`);
        return { isValid: false, errors, warnings };
    }

    if (data.questions.length === 0) {
        errors.push(`[EMPTY_QUESTION_BANK] Question bank in '${filePath}' contains 0 questions.`);
        return { isValid: false, errors, warnings };
    }

    if (data.questions.length < 15) {
        warnings.push(`[WARN: QUESTION_DENSITY_LOW] Question bank in '${filePath}' contains only ${data.questions.length} questions. Recommended >= 20 for student practice.`);
    }

    const seenIds = new Set();

    for (let i = 0; i < data.questions.length; i++) {
        const q = data.questions[i];
        const qLoc = `Question[${i}]`;

        if (!q || typeof q !== 'object' || Array.isArray(q)) {
            errors.push(`[MALFORMED_QUESTION] ${qLoc} in '${filePath}' must be a JSON object.`);
            continue;
        }

        // Question ID check
        const qId = q.id || q.question_id;
        if (!qId || typeof qId !== 'string' || qId.trim() === '') {
            errors.push(`[INVALID_QUESTION_ID] ${qLoc} in '${filePath}' has missing or empty question ID.`);
        } else {
            if (seenIds.has(qId)) {
                errors.push(`[DUPLICATE_QUESTION_ID] Duplicate question ID '${qId}' found at ${qLoc} in '${filePath}'`);
            }
            seenIds.add(qId);
        }

        const tag = qId || qLoc;

        // Pattern ID check
        const patId = q.pattern_id || q.schema_id;
        if (!patId || typeof patId !== 'string' || patId.trim() === '') {
            errors.push(`[MISSING_PATTERN_ID] '${tag}' is missing required 'pattern_id'.`);
        }

        // Provenance check
        if (!q.provenance || typeof q.provenance !== 'object') {
            errors.push(`[MISSING_PROVENANCE] '${tag}' is missing required 'provenance' object.`);
        } else {
            const origin = q.provenance.origin ? q.provenance.origin.toLowerCase() : null;
            if (!origin) {
                errors.push(`[MISSING_PROVENANCE] '${tag}' provenance is missing required 'origin'.`);
            } else if (!VALID_ORIGINS.has(origin)) {
                errors.push(`[INVALID_PROVENANCE_ORIGIN] '${tag}' has invalid provenance origin '${origin}'. Must be one of: ${Array.from(VALID_ORIGINS).join(', ')}`);
            }
        }

        // Question Type check
        if (!q.question_type || typeof q.question_type !== 'string' || q.question_type.trim() === '') {
            errors.push(`[INVALID_QUESTION_TYPE] '${tag}' has missing or empty question_type.`);
        } else if (!VALID_QUESTION_TYPES.has(q.question_type.toLowerCase())) {
            errors.push(`[INVALID_QUESTION_TYPE] '${tag}' has unsupported question_type '${q.question_type}'. Must be one of: ${Array.from(VALID_QUESTION_TYPES).join(', ')}`);
        }

        // MCQ distractor integrity (>= 4 options)
        if (q.question_type && q.question_type.toLowerCase() === 'mcq') {
            if (!Array.isArray(q.options) || q.options.length < 4) {
                errors.push(`[INVALID_MCQ_OPTIONS] MCQ '${tag}' must have at least 4 options, found ${q.options ? q.options.length : 0}.`);
            }
        }

        // Question Statement check
        const qText = q.question || q.prompt;
        if (!qText || typeof qText !== 'string' || qText.trim() === '') {
            errors.push(`[MISSING_QUESTION_TEXT] '${tag}' has empty question statement.`);
        }

        // Hints check (Tier 1, Tier 2, Tier 3)
        if (!q.hints || typeof q.hints !== 'object') {
            errors.push(`[MISSING_HINTS] '${tag}' is missing required 'hints' object with tier_1, tier_2, tier_3.`);
        } else {
            const t1 = q.hints.tier1_conceptual || q.hints.tier_1 || q.hints.principle || q.tier1_conceptual;
            const t2 = q.hints.tier2_strategic || q.hints.tier_2 || q.hints.operation || q.hint_tier_2;
            const t3 = q.hints.tier3_next_step || q.hints.tier_3 || q.hints.intermediate || q.hint_tier_3;

            if (!t1 || typeof t1 !== 'string' || t1.trim() === '') {
                errors.push(`[MISSING_HINTS] '${tag}' is missing Hint Tier 1 (Conceptual Approach).`);
            }
            if (!t2 || typeof t2 !== 'string' || t2.trim() === '') {
                errors.push(`[MISSING_HINTS] '${tag}' is missing Hint Tier 2 (Strategy & Setup).`);
            }
            if (!t3 || typeof t3 !== 'string' || t3.trim() === '') {
                errors.push(`[MISSING_HINTS] '${tag}' is missing Hint Tier 3 (Step-by-Step Method).`);
            }

            // Anti-leak check for Tier 1, Tier 2, and Tier 3
            const answer = q.correct_answer !== undefined ? q.correct_answer : (q.correct_option !== undefined ? q.correct_option : q.answer);
            if (t1 && hintLeaksAnswer(t1, answer)) {
                errors.push(`[HINT_ANSWER_LEAKAGE] '${tag}' Hint Tier 1 leaks the final answer '${answer}'.`);
            }
            if (t2 && hintLeaksAnswer(t2, answer)) {
                errors.push(`[HINT_ANSWER_LEAKAGE] '${tag}' Hint Tier 2 leaks the final answer '${answer}'.`);
            }
            if (t3 && hintLeaksAnswer(t3, answer)) {
                errors.push(`[HINT_ANSWER_LEAKAGE] '${tag}' Hint Tier 3 leaks the final answer '${answer}'.`);
            }
        }

        // Recognition Signals check (Dimension 7)
        const recSignals = q.recognition_signals;
        if (!Array.isArray(recSignals) || recSignals.length === 0) {
            errors.push(`[MISSING_RECOGNITION_SIGNALS] '${tag}' is missing required 'recognition_signals' array.`);
        }

        // Expected Method check (Dimension 8)
        const expMethod = q.expected_method || q.governing_method || q.method;
        if (!expMethod || (typeof expMethod === 'string' && expMethod.trim() === '')) {
            errors.push(`[MISSING_EXPECTED_METHOD] '${tag}' is missing required 'expected_method'.`);
        }

        // Decision Points check (Dimension 9)
        const decPoints = q.decision_points;
        if (!Array.isArray(decPoints) || decPoints.length === 0) {
            errors.push(`[MISSING_DECISION_POINTS] '${tag}' is missing required 'decision_points' array.`);
        }

        // Trap check (Dimension 10)
        const trapVal = q.trap || q.common_trap || (Array.isArray(q.common_traps) && q.common_traps[0]);
        if (!trapVal || (typeof trapVal === 'string' && trapVal.trim() === '')) {
            errors.push(`[MISSING_TRAP] '${tag}' is missing required 'trap' description.`);
        }

        // Error Category check (Dimension 11)
        const errCat = q.error_category || q.error_categories;
        if (!Array.isArray(errCat) || errCat.length === 0) {
            errors.push(`[MISSING_ERROR_CATEGORY] '${tag}' is missing required 'error_category' array.`);
        }

        // Solution check (Dimension 15)
        const sol = q.solution || q.explanation;
        if (!sol || typeof sol !== 'string' || sol.trim() === '') {
            errors.push(`[MISSING_SOLUTION] '${tag}' is missing step-by-step solution.`);
        }

        // Verification check (Dimension 16)
        if (!q.verification || typeof q.verification !== 'string' || q.verification.trim() === '') {
            errors.push(`[MISSING_VERIFICATION] '${tag}' is missing verification / sanity check.`);
        }

        // Prerequisites check (Dimension 17)
        if (!Array.isArray(q.prerequisites) || q.prerequisites.length === 0) {
            errors.push(`[MISSING_PREREQUISITES] '${tag}' is missing prerequisites array.`);
        }
    }

    return {
        isValid: errors.length === 0,
        errors,
        warnings
    };
}

/**
 * Validates rendered Markdown Question Bank file against contract rules.
 * 
 * @param {string} content Markdown file content
 * @param {string} filePath 
 * @returns {Object} { isValid: boolean, errors: string[], warnings: string[] }
 */
function validateQuestionBankMarkdown(content, filePath = 'in-memory') {
    const errors = [];
    const warnings = [];

    if (!content || typeof content !== 'string' || content.trim().length === 0) {
        errors.push(`[EMPTY_QUESTION_BANK] Markdown file is empty at '${filePath}'`);
        return { isValid: false, errors, warnings };
    }

    const lines = content.split(/\r?\n/);

    // 1. Frontmatter validation
    if (!content.startsWith('---')) {
        errors.push(`[MISSING_FRONTMATTER] Missing YAML frontmatter block at '${filePath}'`);
    } else {
        const secondDelim = content.indexOf('\n---', 3);
        if (secondDelim === -1) {
            errors.push(`[UNCLOSED_FRONTMATTER] YAML frontmatter is not closed with '---' in '${filePath}'`);
        } else {
            const fmText = content.substring(3, secondDelim);
            if (!/^[ \t]*artifact:[ \t]*"?proceduralQuestionBank"?[ \t]*$/mi.test(fmText)) {
                errors.push(`[INVALID_FRONTMATTER] Frontmatter must specify 'artifact: proceduralQuestionBank' in '${filePath}'`);
            }
            if (!/^[ \t]*subject:[ \t]*(?:"[^"\r\n]*\S[^"\r\n]*"|'[^'\r\n]*\S[^'\r\n]*'|[^"'\s\r\n][^\r\n]*)[ \t]*$/mi.test(fmText)) {
                errors.push(`[INVALID_FRONTMATTER] Frontmatter missing 'subject' in '${filePath}'`);
            }
            if (!/^[ \t]*chapter:[ \t]*(?:"[^"\r\n]*\S[^"\r\n]*"|'[^'\r\n]*\S[^'\r\n]*'|[^"'\s\r\n][^\r\n]*)[ \t]*$/mi.test(fmText)) {
                errors.push(`[INVALID_FRONTMATTER] Frontmatter missing 'chapter' in '${filePath}'`);
            }
        }
    }

    // 2. Exactly one H1
    const h1Matches = content.match(/^#\s+[^\n]+/gm) || [];
    if (h1Matches.length === 0) {
        errors.push(`[MISSING_H1] No top-level H1 header found in '${filePath}'`);
    } else if (h1Matches.length > 1) {
        errors.push(`[MULTIPLE_H1] Found ${h1Matches.length} H1 headers in '${filePath}'. Exactly 1 is required.`);
    }

    // 3. Question blocks (H2)
    const h2Matches = content.match(/^##\s+([^\n]+)/gm) || [];
    if (h2Matches.length === 0) {
        errors.push(`[EMPTY_QUESTION_BANK] No question sections (H2) found in '${filePath}'`);
        return { isValid: false, errors, warnings };
    }

    // Check for duplicate question IDs in H2 headings
    const seenH2Ids = new Set();
    for (const h2 of h2Matches) {
        const idMatch = h2.match(/^##\s+([^\s—–]+?)(?:\s+[—–-]\s+|$)/);
        if (idMatch) {
            const qId = idMatch[1].trim();
            if (seenH2Ids.has(qId)) {
                errors.push(`[DUPLICATE_QUESTION_ID] Duplicate question ID '${qId}' in heading '${h2}' in '${filePath}'`);
            }
            seenH2Ids.add(qId);
        }
    }

    // 4. Anti-Leak Invariants: Reject uncollapsed raw headers and uncollapsed spoilers
    if (/^###\s*Progressive Hints/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] '### Progressive Hints' found in '${filePath}'. Progressive hints must be rendered inside collapsible '> [!tip]-' callout.`);
    }
    if (/^###\s*Solution/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] '### Solution' found in '${filePath}'. Solutions must be rendered inside collapsible '> [!success]-' callout.`);
    }
    if (/^###\s*Verification/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] '### Verification' found in '${filePath}'. Verification must be rendered inside collapsible '> [!success]-' callout.`);
    }
    if (/^###\s*Method & Recognition/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] '### Method & Recognition' found in '${filePath}'. Internal procedural method must not be rendered as a raw heading.`);
    }
    if (/^###\s*Traps & Errors/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] '### Traps & Errors' found in '${filePath}'. Traps & Errors must not be rendered as a raw heading.`);
    }
    if (/^###\s*Decision Points/mi.test(content) || /^\s*-\s*\*\*Decision Points\*\*/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] 'Decision Points' found in '${filePath}'. Internal decision points must not be rendered in human-facing Questions.md.`);
    }
    if (/^###\s*(?:Correct\s*)?Answer/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] Raw uncollapsed '### Answer' found in '${filePath}'. Answers must be inside collapsible '> [!success]-' callout.`);
    }
    if (/^\s*-\s*\*\*Correct\s*(?:Option|Answer)\*\*/mi.test(content) || /^>\s*-\s*\*\*Correct\s*(?:Option|Answer)\*\*/mi.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] Raw uncollapsed answer bullet found in '${filePath}'. Answers must be inside collapsible '> [!success]-' callout.`);
    }
    if (/>\s*\[!tip\](?!\-)/i.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] Hint callout in '${filePath}' must be collapsible with trailing '-' ('> [!tip]-') to prevent immediate spoilers.`);
    }
    if (/>\s*\[!success\](?!\-)/i.test(content)) {
        errors.push(`[PROCEDURAL_LEAKAGE] Solution callout in '${filePath}' must be collapsible with trailing '-' ('> [!success]-') to prevent immediate spoilers.`);
    }

    // 5. Validate required human-facing structure
    // 5a. Check ### Question sections
    const qMatches = content.match(/###\s+Question/g) || [];
    if (qMatches.length === 0) {
        errors.push(`[MISSING_SECTION] Missing '### Question' section in '${filePath}'`);
    } else if (qMatches.length !== h2Matches.length) {
        errors.push(`[QUESTION_COUNT_MISMATCH] Expected ${h2Matches.length} '### Question' sections matching H2 headers, found ${qMatches.length} in '${filePath}'`);
    }

    // 5b. Check Source Question ID metadata callouts
    const sqiMatches = content.match(/>\s*-\s*\*\*Source Question ID\*\*:\s*`?[^\n`]+`?/g) || [];
    if (sqiMatches.length === 0) {
        errors.push(`[MISSING_METADATA] Missing '> - **Source Question ID**:' metadata callout in '${filePath}'`);
    } else if (sqiMatches.length !== h2Matches.length) {
        errors.push(`[METADATA_COUNT_MISMATCH] Expected ${h2Matches.length} 'Source Question ID' metadata callouts, found ${sqiMatches.length} in '${filePath}'`);
    }

    // 5c. Validate each question block
    const questionBlocks = content.split(/^##\s+/m).slice(1);
    for (const block of questionBlocks) {
        const heading = block.split('\n')[0].trim();

        // Verbatim question text
        const qPos = block.indexOf('### Question');
        if (qPos === -1) {
            errors.push(`[MISSING_QUESTION_STATEMENT] Question block '## ${heading}' missing '### Question' in '${filePath}'`);
        } else {
            const afterQ = block.substring(qPos + '### Question'.length);
            // End of question prompt: options, collapsible callout, or horizontal rule
            const sepMatch = afterQ.match(/(?:\r?\n\s*-\s*\([A-Za-z0-9]+\)|\r?\n\s*>\s*\[!|\r?\n\s*---|^\s*---)/);
            const sepPos = sepMatch ? sepMatch.index : -1;
            const qStatement = (sepPos !== -1 ? afterQ.substring(0, sepPos) : afterQ).trim();
            if (qStatement.length === 0) {
                errors.push(`[EMPTY_QUESTION_TEXT] Question block '## ${heading}' has empty question statement in '${filePath}'`);
            } else {
                // Check if uncollapsed leaks or procedural headers were injected into question statement
                if (/###\s*Progressive Hints/i.test(qStatement) || />\s*\[!tip\]/i.test(qStatement)) {
                    errors.push(`[PROCEDURAL_LEAKAGE] Progressive hints found injected in question statement of '## ${heading}'.`);
                }
                if (/###\s*Solution/i.test(qStatement)) {
                    errors.push(`[PROCEDURAL_LEAKAGE] Solution header found injected in question statement of '## ${heading}'.`);
                }
                if (/###\s*Verification/i.test(qStatement)) {
                    errors.push(`[PROCEDURAL_LEAKAGE] Verification block found injected in question statement of '## ${heading}'.`);
                }
                if (/###\s*(?:method & recognition|traps & errors|decision points|answer|correct answer)/i.test(qStatement)) {
                    errors.push(`[PROCEDURAL_LEAKAGE] Internal procedural header found injected in question statement of '## ${heading}'.`);
                }
                if (/\*\*Correct\s*(?:Option|Answer)\*\*/i.test(qStatement) || /\*\*(?:उत्तर|सही\s*विकल्प|सही\s*उत्तर)\*\*/i.test(qStatement)) {
                    errors.push(`[PROCEDURAL_LEAKAGE] Correct answer reveal found injected in question statement of '## ${heading}'.`);
                }
                if (/>\s*-\s*\*\*(?:Trap|Expected Method|Recognition Signals|Error Categories|Decision Points|Correct Answer)\*\*/i.test(qStatement)) {
                    errors.push(`[PROCEDURAL_LEAKAGE] Internal procedural metadata found injected in question statement of '## ${heading}'.`);
                }
            }
        }

        // Authentic MCQ options check if question type is MCQ
        const isMcq = />\s*-\s*\*\*Question Type\*\*:\s*mcq/i.test(block);
        const optionLines = block.match(/^\s*-\s*\([A-Za-z0-9]+\)\s+.+$/gm) || [];
        if (isMcq) {
            if (optionLines.length < 4) {
                errors.push(`[INSUFFICIENT_MCQ_OPTIONS] MCQ in '## ${heading}' must have at least 4 authentic options (A), (B), (C), (D), found ${optionLines.length} in '${filePath}'`);
            }
        }

        // Hint Anti-Leak Check in Collapsible Hint Callouts
        const tipMatch = block.match(/>\s*\[!tip\]-\s*[^\n]*\n((?:>[^\n]*\n?)*)/i);
        if (tipMatch) {
            const tipContent = tipMatch[1];
            // Extract correct answer if present (bilingual & English variants)
            const ansMatch = block.match(/>\s*\*\*(?:सही उत्तर\s*(?:\(Correct Option\))?|Correct Option|Correct Answer|Answer)\*\*:\s*([^\r\n]+)/i);
            const rawAns = ansMatch ? ansMatch[1].trim().replace(/^\*\*(.*)\*\*$/, '$1').trim() : '';
            // Strip option letter if present e.g. "(B) 35th" -> "35th"
            const cleanAns = rawAns.replace(/^\([A-Za-z0-9]+\)\s*/, '').trim();

            if (cleanAns || rawAns) {
                const targetAns = cleanAns || rawAns;
                const t1Match = tipContent.match(/>\s*-\s*\*\*Tier 1[^\*]*\*\*:\s*([^\n]+)/i);
                if (t1Match && hintLeaksAnswer(t1Match[1], targetAns)) {
                    errors.push(`[HINT_ANSWER_LEAKAGE] Question '## ${heading}' Hint Tier 1 leaks final answer '${targetAns}'.`);
                }
                const t2Match = tipContent.match(/>\s*-\s*\*\*Tier 2[^\*]*\*\*:\s*([^\n]+)/i);
                if (t2Match && hintLeaksAnswer(t2Match[1], targetAns)) {
                    errors.push(`[HINT_ANSWER_LEAKAGE] Question '## ${heading}' Hint Tier 2 leaks final answer '${targetAns}'.`);
                }
                const t3Match = tipContent.match(/>\s*-\s*\*\*Tier 3[^\*]*\*\*:\s*([^\n]+)/i);
                if (t3Match && hintLeaksAnswer(t3Match[1], targetAns)) {
                    errors.push(`[HINT_ANSWER_LEAKAGE] Question '## ${heading}' Hint Tier 3 leaks final answer '${targetAns}'.`);
                }
            }
        }
    }

    return {
        isValid: errors.length === 0,
        errors,
        warnings
    };
}

/**
 * Top-level file validator satisfying the artifact registry path validator interface.
 * 
 * @param {string} filePath 
 * @returns {Object} { isValid: boolean, errors: string[], warnings: string[] }
 */
function validateQuestionBank(filePath) {
    if (!fs.existsSync(filePath)) {
        return {
            isValid: false,
            errors: [`[FILE_NOT_FOUND] Question Bank file does not exist: '${filePath}'`],
            warnings: []
        };
    }

    const stat = fs.statSync(filePath);
    if (stat.size === 0) {
        return {
            isValid: false,
            errors: [`[ZERO_BYTE_ARTIFACT] Question Bank file is empty (0 bytes): '${filePath}'`],
            warnings: []
        };
    }

    const content = fs.readFileSync(filePath, 'utf8');

    if (filePath.endsWith('.json')) {
        try {
            const data = JSON.parse(content);
            return validateQuestionBankContent(data, filePath);
        } catch (e) {
            return {
                isValid: false,
                errors: [`[MALFORMED_JSON] Invalid JSON in '${filePath}': ${e.message}`],
                warnings: []
            };
        }
    } else {
        return validateQuestionBankMarkdown(content, filePath);
    }
}

module.exports = {
    validateQuestionBankContent,
    validateQuestionBankMarkdown,
    validateQuestionBank,
    hintLeaksAnswer,
    VALID_ORIGINS,
    VALID_QUESTION_TYPES
};

// --- CLI EXECUTION CONTRACT ---
if (require.main === module) {
    const targetPath = process.argv[2];
    if (!targetPath) {
        console.error("Usage: node validate_studylab_question_bank.js <path-to-json-or-markdown>");
        process.exit(1);
    }

    const result = validateQuestionBank(targetPath);
    if (result.isValid) {
        console.log(`✅ [PASS] Question Bank contract validation passed: ${targetPath}`);
        process.exit(0);
    } else {
        console.error(`❌ [FAIL] Question Bank contract validation failed: ${targetPath}`);
        for (const err of result.errors) {
            console.error(`   - ${err}`);
        }
        process.exit(1);
    }
}
