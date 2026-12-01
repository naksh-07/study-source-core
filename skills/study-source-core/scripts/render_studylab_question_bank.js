/**
 * study-source-core StudyLab Question Bank Markdown Renderer (`render_studylab_question_bank.js`)
 * 
 * Deterministically renders canonical StudyLab procedural question representations into
 * clean, lightweight, spoiler-free human-facing Obsidian Markdown question banks at:
 * Study Materials/[Subject]/[Chapter]/Questions/[Chapter]_Questions.md
 * 
 * Preserves 100% source-question cardinality and stable Source Question ID (SQI) traceability,
 * while isolating internal procedural intelligence (solution DAGs, 3-tier hints, verification,
 * traps, error codes) within the internal canonical JSON AST (Optional/<Chapter>_PracticeQuestions.json).
 */

const fs = require('fs');
const path = require('path');
const { getCanonicalArtifactPaths, getVaultRoot } = require('./path_resolver');

/**
 * Normalizes question object to ensure all 17 canonical fields are properly shaped.
 * 
 * @param {Object} q Raw question item
 * @param {Object} [patternMap={}] Pattern reference lookup
 * @returns {Object} Normalized question item
 */
function normalizeQuestionItem(q, patternMap = {}, index = 0) {
    const pattern = (q.pattern_id && patternMap[q.pattern_id]) ? patternMap[q.pattern_id] : {};

    // 1. Question ID
    const id = q.id || q.question_id || 'unknown-q';

    // Source Question ID & Question Number
    const source_question_id = q.source_question_id || q.source_id || q.id || '';
    const question_number = (q.question_number !== undefined && q.question_number !== null && q.question_number !== '')
        ? q.question_number
        : ((q.provenance && q.provenance.question_number !== undefined && q.provenance.question_number !== null && q.provenance.question_number !== '')
            ? q.provenance.question_number
            : (index !== undefined && index !== null ? (index + 1) : ''));

    // 2. Pattern ID
    const pattern_id = q.pattern_id || q.schema_id || pattern.id || 'unknown-pattern';
    const patternTitle = q.patternTitle || q.pattern_title || pattern.name || pattern.title || pattern_id;

    // 3. Provenance
    let provenance = q.provenance;
    if (!provenance || typeof provenance !== 'object') {
        const origin = q.origin_type ? q.origin_type.toLowerCase() : (q.origin || 'authentic_pyq');
        provenance = {
            origin: origin,
            source: (q.source_provenance && q.source_provenance.source_book) || 'Authorized Evidence Pack'
        };
    } else if (!provenance.origin) {
        provenance.origin = q.origin_type ? q.origin_type.toLowerCase() : (q.origin || 'authentic_pyq');
    }
    if (q.exam && !provenance.exam) provenance.exam = q.exam;
    if (q.year && !provenance.year) provenance.year = q.year;
    if (q.shift && !provenance.shift) provenance.shift = q.shift;

    // Normalize origin strings
    const validOrigins = ['authentic_pyq', 'source_derived', 'curated_source', 'derived_variant', 'synthetic_schema'];
    if (!validOrigins.includes(provenance.origin.toLowerCase())) {
        provenance.origin = 'authentic_pyq';
    } else {
        provenance.origin = provenance.origin.toLowerCase();
    }

    // 4. Question Type
    const question_type = q.question_type || 'numerical';

    // 5. Difficulty
    const difficulty = q.difficulty !== undefined ? q.difficulty : (pattern.difficulty || 2.0);

    // 6. Question statement
    const questionText = q.question || q.prompt || '';

    // Options (for MCQ)
    const options = Array.isArray(q.options) ? q.options : [];

    // 7. Recognition Signals
    let recognition_signals = q.recognition_signals;
    if (!Array.isArray(recognition_signals) || recognition_signals.length === 0) {
        if (pattern.recognition_signals && Array.isArray(pattern.recognition_signals)) {
            recognition_signals = pattern.recognition_signals;
        } else if (pattern.deep_structure) {
            recognition_signals = [pattern.deep_structure];
        } else if (q.structural_tags && Array.isArray(q.structural_tags)) {
            recognition_signals = q.structural_tags;
        } else {
            recognition_signals = [];
        }
    }

    // 8. Expected Method
    let expected_method = q.expected_method;
    if (!expected_method) {
        if (pattern.governing_method && typeof pattern.governing_method === 'object') {
            expected_method = pattern.governing_method.name || (pattern.governing_method.standard_algorithm ? pattern.governing_method.standard_algorithm.join(' -> ') : '');
        } else if (pattern.governing_method && typeof pattern.governing_method === 'string') {
            expected_method = pattern.governing_method;
        } else if (pattern.method) {
            expected_method = pattern.method;
        } else {
            expected_method = '';
        }
    }

    // 9. Decision Points
    let decision_points = q.decision_points;
    if (!Array.isArray(decision_points) || decision_points.length === 0) {
        if (pattern.decision_points && Array.isArray(pattern.decision_points)) {
            decision_points = pattern.decision_points;
        } else {
            decision_points = [];
        }
    }

    // 10. Trap
    let trap = q.trap;
    if (!trap) {
        if (q.diagnostic && q.diagnostic.misconception) {
            trap = q.diagnostic.misconception;
        } else if (pattern.common_traps && Array.isArray(pattern.common_traps) && pattern.common_traps.length > 0) {
            trap = pattern.common_traps[0];
        } else if (pattern.common_trap) {
            trap = pattern.common_trap;
        } else {
            trap = '';
        }
    }

    // 11. Error Category
    let error_category = q.error_category || q.error_categories;
    if (!Array.isArray(error_category) || error_category.length === 0) {
        if (pattern.error_categories && Array.isArray(pattern.error_categories)) {
            error_category = pattern.error_categories;
        } else if (q.diagnostic && q.diagnostic.error_categories) {
            error_category = q.diagnostic.error_categories;
        } else {
            error_category = [];
        }
    }

    // 12-14. Hints (Tiers 1, 2, 3)
    let hints = { tier1_conceptual: '', tier2_strategic: '', tier3_next_step: '' };
    if (Array.isArray(q.hints)) {
        for (const h of q.hints) {
            const tierNum = h.tier || h.tier_number || h.level;
            const text = h.text || h.hint || h.content || '';
            if (tierNum === 1) hints.tier1_conceptual = text;
            else if (tierNum === 2) hints.tier2_strategic = text;
            else if (tierNum === 3) hints.tier3_next_step = text;
        }
    } else if (q.hints && typeof q.hints === 'object') {
        hints.tier1_conceptual = q.hints.tier1_conceptual || q.hints.hint_tier_1 || q.hints.principle || q.hints.hint_principle || q.hints.tier1_approach || q.tier1_conceptual || q.hint_tier_1 || '';
        hints.tier2_strategic = q.hints.tier2_strategic || q.hints.tier2_strategic_method || q.hints.hint_tier_2 || q.hints.operation || q.hints.hint_operation || q.hints.tier2_formula || q.tier2_strategic || q.hint_tier_2 || '';
        hints.tier3_next_step = q.hints.tier3_next_step || q.hints.tier3_next_step_setup || q.hints.hint_tier_3 || q.hints.intermediate || q.hints.hint_intermediate || q.hints.tier3_setup || q.tier3_next_step || q.hint_tier_3 || '';
    } else if ((q.tier1_conceptual || q.hint_tier_1) && (q.tier2_strategic || q.hint_tier_2) && (q.tier3_next_step || q.hint_tier_3)) {
        hints.tier1_conceptual = q.tier1_conceptual || q.hint_tier_1 || '';
        hints.tier2_strategic = q.tier2_strategic || q.hint_tier_2 || '';
        hints.tier3_next_step = q.tier3_next_step || q.hint_tier_3 || '';
    }
    hints.tier2_strategic_method = hints.tier2_strategic;
    hints.tier3_next_step_setup = hints.tier3_next_step;

    // 15. Solution
    const solution = q.solution || q.explanation || '';

    // 16. Verification
    let verification = q.verification || '';
    if (!verification && q.tolerance !== undefined && q.units) {
        verification = `उत्तर की जांच: गणना मान को मूल समीकरण में प्रतिस्थापित करके संतुष्ट करें। (सटीकता: ±${q.tolerance} ${q.units})`;
    }

    // 17. Prerequisites
    let prerequisites = q.prerequisites;
    if (!Array.isArray(prerequisites) || prerequisites.length === 0) {
        if (pattern.prerequisites && Array.isArray(pattern.prerequisites)) {
            prerequisites = pattern.prerequisites;
        } else {
            prerequisites = [];
        }
    }

    return {
        id,
        source_question_id,
        question_number,
        pattern_id,
        patternTitle,
        provenance,
        question_type,
        difficulty,
        question: questionText,
        options,
        correct_answer: q.correct_answer !== undefined ? q.correct_answer : (q.correct_option !== undefined ? q.correct_option : q.answer),
        recognition_signals,
        expected_method,
        decision_points,
        trap,
        error_category,
        hints,
        solution,
        verification,
        prerequisites
    };
}

/**
 * Deterministically renders canonical StudyLab Question Bank data into Obsidian Markdown.
 * 
 * @param {Object} data Canonical Question Bank payload
 * @returns {string} Fully rendered Obsidian Markdown document
 */
function renderQuestionBankToMarkdown(data) {
    if (!data || typeof data !== 'object') {
        throw new Error('INVALID_INPUT: Question Bank data must be a non-null object');
    }

    const subject = data.subject || data.domain || 'General';
    const chapter = data.chapter || 'Overview';
    const rawQuestions = Array.isArray(data.questions) ? data.questions : [];

    // Build pattern lookup map if patterns exist
    const patternMap = {};
    if (Array.isArray(data.patterns)) {
        for (const p of data.patterns) {
            if (p.id) patternMap[p.id] = p;
        }
    }

    const questions = rawQuestions.map((q, idx) => normalizeQuestionItem(q, patternMap, idx));

    // 1. YAML Frontmatter
    const frontmatter = [
        '---',
        `subject: "${subject}"`,
        `chapter: "${chapter}"`,
        `artifact: "proceduralQuestionBank"`,
        `schema_version: "${data.schema_version || '1.0.0'}"`,
        `total_questions: ${questions.length}`,
        `domain: "${subject}"`,
        '---'
    ].join('\n');

    // 2. Single H1 Header
    const h1 = `# ${chapter} — Procedural Question Bank`;

    // 3. Chapter Overview Callout
    const overviewCallout = [
        '> [!info] Chapter Overview',
        `> - **Subject / Domain**: ${subject}`,
        `> - **Chapter**: ${chapter}`,
        `> - **Skill ID**: \`${data.skill_id || `${subject.toLowerCase()}.${chapter.toLowerCase()}`}\``,
        `> - **Language**: ${data.language || 'Hindi-first (Bilingual)'}`,
        `> - **Total Practice Questions**: ${questions.length}`,
        `> - **Architecture**: StudyLab Semantic Pipeline (Source-First Practice Universe)`
    ].join('\n');

    // 4. Render Questions
    const questionBlocks = [];

    for (const q of questions) {
        const block = [];

        // H2 Question Header
        block.push(`## ${q.id} — ${q.patternTitle}`);

        // Question Metadata Callout
        const metaLines = ['> [!info] Question Metadata'];
        if (q.source_question_id) {
            metaLines.push(`> - **Source Question ID**: \`${q.source_question_id}\``);
        }
        if (q.question_number) {
            metaLines.push(`> - **Question Number / Reference**: ${q.question_number}`);
        }
        const exam = (q.provenance && q.provenance.exam) || q.exam;
        const year = (q.provenance && q.provenance.year) || q.year;
        const shift = (q.provenance && q.provenance.shift) || q.shift;
        if (exam) {
            metaLines.push(`> - **Exam**: ${exam}`);
        }
        if (year) {
            metaLines.push(`> - **Year**: ${year}`);
        }
        if (shift) {
            metaLines.push(`> - **Shift**: ${shift}`);
        }
        metaLines.push(`> - **Pattern ID**: \`${q.pattern_id}\``);
        if (q.patternTitle && q.patternTitle !== q.pattern_id) {
            metaLines.push(`> - **Topic / Pattern**: ${q.patternTitle}`);
        }
        const provenanceDetails = (q.provenance && q.provenance.source) ? ` (${q.provenance.source})` : '';
        metaLines.push(`> - **Provenance**: \`${q.provenance.origin}\`${provenanceDetails}`);
        metaLines.push(`> - **Question Type**: ${q.question_type}`);
        metaLines.push(`> - **Difficulty**: ${q.difficulty}`);
        block.push(metaLines.join('\n'));

        // Question Statement
        block.push('### Question');
        block.push(q.question.trim());

        // MCQ Options
        if (q.options && q.options.length > 0) {
            const optionLines = q.options.map((opt, idx) => {
                const label = String.fromCharCode(65 + idx);
                // Avoid double prefixing if option string already starts with (A), A., (E), etc.
                const cleanOpt = (typeof opt === 'string' && /^(?:\([A-Za-z0-9]+\)|[A-Za-z0-9]+\s*[\.\):-](?!\d))\s*/.test(opt))
                    ? opt.replace(/^\(?[A-Za-z0-9]+\)?\s*[\s.:-]?\s*/, '')
                    : opt;
                return `- (${label}) ${cleanOpt}`;
            });
            block.push(optionLines.join('\n'));
        }

        // Collapsible 3-Tier Hints Callout
        const hasT1 = q.hints && q.hints.tier1_conceptual && String(q.hints.tier1_conceptual).trim().length > 0;
        const hasT2 = q.hints && q.hints.tier2_strategic && String(q.hints.tier2_strategic).trim().length > 0;
        const hasT3 = q.hints && q.hints.tier3_next_step && String(q.hints.tier3_next_step).trim().length > 0;
        if (hasT1 || hasT2 || hasT3) {
            const hintLines = ['> [!tip]- संकेत (3-Tier Hints)'];
            if (hasT1) {
                hintLines.push(`> - **Tier 1 (संकल्पना / Approach)**: ${String(q.hints.tier1_conceptual).trim()}`);
            }
            if (hasT2) {
                hintLines.push(`> - **Tier 2 (सूत्र / Formula)**: ${String(q.hints.tier2_strategic).trim()}`);
            }
            if (hasT3) {
                hintLines.push(`> - **Tier 3 (हल की दिशा / Setup)**: ${String(q.hints.tier3_next_step).trim()}`);
            }
            block.push(hintLines.join('\n'));
        }

        // Collapsible Answer & Step-by-Step Solution Callout
        const hasSolution = q.solution && String(q.solution).trim().length > 0;
        const hasAnswer = q.correct_answer !== undefined && q.correct_answer !== null && String(q.correct_answer).trim().length > 0;
        const hasVerification = q.verification && String(q.verification).trim().length > 0;

        if (hasAnswer || hasSolution || hasVerification) {
            const solutionLines = ['> [!success]- उत्तर एवं विस्तृत हल (Answer & Explanation)'];

            if (hasAnswer) {
                const ansRaw = String(q.correct_answer).trim();
                let ansDisplay = ansRaw;
                if (Array.isArray(q.options) && q.options.length > 0) {
                    let matchIdx = -1;
                    for (let idx = 0; idx < q.options.length; idx++) {
                        const opt = q.options[idx];
                        const cleanOpt = (typeof opt === 'string' && /^(?:\([A-Za-z0-9]+\)|[A-Za-z0-9]+\s*[\.\):-](?!\d))\s*/.test(opt))
                            ? opt.replace(/^\(?[A-Za-z0-9]+\)?\s*[\s.:-]?\s*/, '').trim()
                            : String(opt).trim();
                        if (cleanOpt.toLowerCase() === ansRaw.toLowerCase() || String(opt).trim().toLowerCase() === ansRaw.toLowerCase()) {
                            matchIdx = idx;
                            break;
                        }
                        const label = String.fromCharCode(65 + idx);
                        if (ansRaw.toUpperCase() === `(${label})` || ansRaw.toUpperCase() === label) {
                            matchIdx = idx;
                            break;
                        }
                    }
                    if (matchIdx !== -1) {
                        const label = String.fromCharCode(65 + matchIdx);
                        const opt = q.options[matchIdx];
                        const cleanOpt = (typeof opt === 'string' && /^(?:\([A-Za-z0-9]+\)|[A-Za-z0-9]+\s*[\.\):-](?!\d))\s*/.test(opt))
                            ? opt.replace(/^\(?[A-Za-z0-9]+\)?\s*[\s.:-]?\s*/, '').trim()
                            : String(opt).trim();
                        ansDisplay = `(${label}) ${cleanOpt}`;
                    }
                }
                solutionLines.push(`> **सही उत्तर (Correct Option)**: **${ansDisplay}**`);
                solutionLines.push('>');
            }

            if (hasSolution) {
                solutionLines.push('> **विस्तृत हल (Step-by-Step Solution)**:');
                const solFormatted = String(q.solution).trim().split(/\r?\n/).map(line => line.trim() ? `> ${line}` : '>').join('\n');
                solutionLines.push(solFormatted);
            }

            if (hasVerification) {
                solutionLines.push('>');
                solutionLines.push('> **उत्तर की जांच / सत्यापन (Verification)**:');
                const verFormatted = String(q.verification).trim().split(/\r?\n/).map(line => line.trim() ? `> ${line}` : '>').join('\n');
                solutionLines.push(verFormatted);
            }

            block.push(solutionLines.join('\n'));
        }

        questionBlocks.push(block.join('\n\n'));
    }

    const body = [
        frontmatter,
        h1,
        overviewCallout,
        questionBlocks.join('\n\n---\n\n')
    ].join('\n\n');

    return body + '\n';
}

/**
 * Compiles canonical Question Bank JSON from existing PracticeQuestions.json and ProblemPatterns.json.
 * 
 * @param {Object|string} practiceQuestions Raw questions or path
 * @param {Object|string} [problemPatterns=null] Raw patterns or path
 * @param {Object} [metadata={}] Extra metadata overrides
 * @returns {Object} Canonical Question Bank data object
 */
function compileCanonicalQuestionBank(practiceQuestions, problemPatterns = null, metadata = {}) {
    let pqData = practiceQuestions;
    if (typeof pqData === 'string' && fs.existsSync(pqData)) {
        pqData = JSON.parse(fs.readFileSync(pqData, 'utf8'));
    }

    let ppData = problemPatterns;
    if (typeof ppData === 'string' && fs.existsSync(ppData)) {
        ppData = JSON.parse(fs.readFileSync(ppData, 'utf8'));
    }

    const domain = metadata.domain || (pqData && pqData.domain) || (ppData && ppData.domain) || 'General';
    const chapter = metadata.chapter || (pqData && pqData.chapter) || (ppData && ppData.chapter) || 'Overview';
    const skill_id = metadata.skill_id || (pqData && pqData.skill_id) || (ppData && ppData.skill_id);

    const rawQuestions = (pqData && Array.isArray(pqData.questions)) ? pqData.questions : [];
    const patterns = (ppData && Array.isArray(ppData.patterns)) ? ppData.patterns : [];

    const patternMap = {};
    for (const p of patterns) {
        if (p && p.id) patternMap[p.id] = p;
    }

    const questions = rawQuestions.map((q, idx) => normalizeQuestionItem(q, patternMap, idx));

    return {
        schema_version: '1.0.0',
        domain,
        chapter,
        skill_id,
        language: (pqData && pqData.language) || 'hi',
        provenance: (pqData && pqData.provenance) || {
            source: 'StudySourceCore Evidence Lineage',
            chapter
        },
        patterns,
        questions
    };
}

/**
 * Reads canonical JSON or PQ/PP files and writes rendered Markdown to output.
 * 
 * @param {string} inputJsonPath 
 * @param {string} outputMdPath 
 * @returns {string} Rendered markdown
 */
function renderQuestionBankFile(inputJsonPath, outputMdPath) {
    if (!fs.existsSync(inputJsonPath)) {
        throw new Error(`FILE_NOT_FOUND: Input JSON not found: ${inputJsonPath}`);
    }

    const raw = fs.readFileSync(inputJsonPath, 'utf8');
    const data = JSON.parse(raw);

    const md = renderQuestionBankToMarkdown(data);

    const outDir = path.dirname(outputMdPath);
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
    }

    fs.writeFileSync(outputMdPath, md, 'utf8');
    return md;
}

module.exports = {
    normalizeQuestionItem,
    renderQuestionBankToMarkdown,
    compileCanonicalQuestionBank,
    renderQuestionBankFile
};

// --- CLI EXECUTION CONTRACT ---
if (require.main === module) {
    try {
        const args = process.argv.slice(2);
        let inputPath = null;
        let outputPath = null;
        let chapter = null;
        let subject = null;

        for (let i = 0; i < args.length; i++) {
            if (args[i] === '--input' && args[i + 1]) {
                inputPath = args[++i];
            } else if (args[i] === '--output' && args[i + 1]) {
                outputPath = args[++i];
            } else if (args[i] === '--chapter' && args[i + 1]) {
                chapter = args[++i];
            } else if (args[i] === '--subject' && args[i + 1]) {
                subject = args[++i];
            }
        }

        if (subject && chapter && !inputPath) {
            const paths = getCanonicalArtifactPaths(subject, chapter);
            const pqPath = paths.practiceQuestions ? paths.practiceQuestions.path : null;
            const ppPath = paths.problemPatternsJson ? paths.problemPatternsJson.path : null;
            outputPath = outputPath || (paths.proceduralQuestionBank ? paths.proceduralQuestionBank.path : null);

            if (pqPath && fs.existsSync(pqPath)) {
                const canonical = compileCanonicalQuestionBank(pqPath, ppPath, { domain: subject, chapter });
                const md = renderQuestionBankToMarkdown(canonical);
                if (outputPath) {
                    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
                    fs.writeFileSync(outputPath, md, 'utf8');
                    console.log(`Successfully rendered Question Bank to: ${outputPath}`);
                } else {
                    console.log(md);
                }
                process.exit(0);
            }
        }

        if (!inputPath || !outputPath) {
            console.error("Usage: node render_studylab_question_bank.js --input <input.json> --output <output.md>");
            console.error("   or: node render_studylab_question_bank.js --subject <subject> --chapter <chapter> [--output <output.md>]");
            process.exit(1);
        }

        renderQuestionBankFile(inputPath, outputPath);
        console.log(`Successfully rendered Question Bank to: ${outputPath}`);
        process.exit(0);
    } catch (e) {
        console.error("Renderer Error:", e.message);
        process.exit(1);
    }
}
