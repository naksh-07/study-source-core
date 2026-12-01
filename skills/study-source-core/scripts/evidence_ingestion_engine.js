/**
 * StudySourceCore Evidence Pack Ingestion Engine (`evidence_ingestion_engine.js`)
 * 
 * Hardens the Source -> Evidence Pack boundary.
 * 
 * Flow:
 *   RAW SOURCE (PDF / Textbook / Markdown / JSON)
 *     ↓
 *   INGEST (Single Read Invariant)
 *     ↓
 *   NORMALIZE (Fail-closed on corrupt/empty data; no silent repairs)
 *     ↓
 *   CHUNK / SEGMENT (Deterministic segmentation with physical coordinates)
 *     ↓
 *   CANONICAL EVIDENCE PACK (Structured object + scratch/evidence-pack.md)
 *     ↓
 *   SOURCE REFERENCES & CRYPTOGRAPHIC PROVENANCE (SHA-256 fingerprinting)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { computeSha256 } = require('./content_lineage_record');
const {
    buildSourceQuestionInventory,
    renderInventoryToEvidenceMarkdown,
    parseInventoryItemsFromMarkdownText
} = require('./source_question_inventory');

/**
 * Normalizes raw input string: ensures LF line endings, strips BOM.
 * Throws FAIL_CLOSED errors on empty or unparseable input.
 */
function normalizeSourceText(rawInput) {
    if (rawInput === undefined || rawInput === null) {
        throw new Error('SOURCE_INGESTION_ERROR: Raw source input cannot be null or undefined');
    }

    let text = typeof rawInput === 'string' ? rawInput : rawInput.toString('utf8');
    
    // Strip UTF-8 Byte Order Mark if present
    if (text.charCodeAt(0) === 0xFEFF) {
        text = text.slice(1);
    }

    // Normalize Windows CRLF to standard LF
    text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    if (text.trim().length === 0) {
        throw new Error('EMPTY_SOURCE_ERROR: Raw source contains zero readable content');
    }

    return text;
}

/**
 * Segments normalized source text into addressable chunks with physical coordinates.
 */
function segmentSourceIntoChunks(sourceText, sourceId, options = {}) {
    const lines = sourceText.split('\n');
    const chunks = [];
    let currentSection = 'Introduction';
    let currentLines = [];
    let currentLineStart = 1;
    let paragraphIndex = 1;
    let chunkIndex = 0;

    function flushCurrentChunk(type = 'prose') {
        if (currentLines.length === 0) return;
        const chunkContent = currentLines.join('\n').trim();
        if (chunkContent.length > 0) {
            const lineEnd = currentLineStart + currentLines.length - 1;
            const chunkHash = computeSha256(chunkContent);
            const chunkId = `chk.${sourceId.replace(/[^a-zA-Z0-9_-]/g, '_')}.${chunkIndex.toString().padStart(3, '0')}.${chunkHash.substring(0, 8)}`;

            chunks.push({
                chunk_id: chunkId,
                chunk_index: chunkIndex,
                chunk_type: type,
                coordinates: {
                    page_start: options.page_start || null,
                    page_end: options.page_end || null,
                    section: currentSection,
                    paragraph: paragraphIndex,
                    line_start: currentLineStart,
                    line_end: lineEnd
                },
                content: chunkContent,
                chunk_hash: chunkHash
            });

            chunkIndex++;
            paragraphIndex++;
        }
        currentLines = [];
    }

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lineNum = i + 1;

        // Check for major heading boundary (# or ##)
        const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
        if (headingMatch) {
            flushCurrentChunk();
            currentSection = headingMatch[1].trim();
            currentLineStart = lineNum;
            currentLines.push(line);
            continue;
        }

        // Empty line indicates paragraph boundary
        if (line.trim() === '') {
            if (currentLines.length > 0) {
                flushCurrentChunk();
                currentLineStart = lineNum + 1;
            }
            continue;
        }

        if (currentLines.length === 0) {
            currentLineStart = lineNum;
        }
        currentLines.push(line);
    }

    flushCurrentChunk();

    if (chunks.length === 0) {
        throw new Error('CHUNKING_ERROR: Source text produced zero valid chunks');
    }

    return chunks;
}

/**
 * Segments structured fixture object into fine-grained entity chunks.
 */
function segmentFixtureIntoChunks(fixture, sourceId, options = {}) {
    const chunks = [];
    let chunkIndex = 0;

    function addChunk(type, section, content, page = null) {
        const str = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
        const chunkHash = computeSha256(str);
        const chunkId = `chk.${sourceId.replace(/[^a-zA-Z0-9_-]/g, '_')}.${chunkIndex.toString().padStart(3, '0')}.${chunkHash.substring(0, 8)}`;

        chunks.push({
            chunk_id: chunkId,
            chunk_index: chunkIndex,
            chunk_type: type,
            coordinates: {
                page_start: page || options.page_start || null,
                page_end: page || options.page_end || null,
                section: section || 'General',
                paragraph: chunkIndex + 1,
                line_start: null,
                line_end: null
            },
            content: str,
            chunk_hash: chunkHash
        });
        chunkIndex++;
    }

    // 1. Metadata chunk
    addChunk('metadata', 'Metadata', {
        chapter: fixture.chapter,
        subject: fixture.subject,
        domain: fixture.domain,
        topic: fixture.topic,
        source_provenance: fixture.source_provenance
    });

    // 2. Concepts chunks
    if (Array.isArray(fixture.concepts)) {
        for (const c of fixture.concepts) {
            addChunk('concept', `Concepts::${c.name || 'Concept'}`, c, c.page);
        }
    }

    // 3. Formulas chunks
    const formulaList = fixture.master_formulas || fixture.formulas;
    if (Array.isArray(formulaList)) {
        for (const f of formulaList) {
            addChunk('formula', `Formulas::${f.name || 'Formula'}`, f, f.page);
        }
    }

    // 4. Problem Patterns chunks
    if (Array.isArray(fixture.problem_patterns)) {
        for (const p of fixture.problem_patterns) {
            addChunk('pattern', `Patterns::${p.title || p.pattern_id || 'Pattern'}`, p);
        }
    }

    // 5. Practice Problems chunks
    const problems = (fixture.source_question_inventory && Array.isArray(fixture.source_question_inventory.questions))
        ? fixture.source_question_inventory.questions
        : (fixture.source_problems || fixture.source_questions || fixture.practice_problems || fixture.practice_questions || fixture.questions);
    if (Array.isArray(problems)) {
        for (const prob of problems) {
            addChunk('problem', `Problems::${prob.source_question_id || prob.id || 'Problem'}`, prob, prob.page);
        }
    }

    // 6. Visual Assets chunks
    const visuals = fixture.visual_assets || fixture.diagrams;
    if (Array.isArray(visuals)) {
        for (const v of visuals) {
            addChunk('visual', `Visual::${v.id || 'Diagram'}`, v, v.page);
        }
    }

    return chunks;
}

/**
 * Extracts structured concepts, formulas, and patterns from markdown text sections.
 */
function extractMarkdownStructuredEntities(text) {
    const concepts = [];
    const formulas = [];
    const patterns = [];

    const lines = text.split(/\r?\n/);
    let currentSection = null;
    let currentEntity = null;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        if (/^##\s*(?:\d+\.?\s*)?(?:Core\s+Concepts|Concepts|Theory|Overview)/i.test(line)) {
            currentSection = 'CONCEPTS';
            currentEntity = null;
            continue;
        } else if (/^##\s*(?:\d+\.?\s*)?(?:Master\s+Formulas|Formulas|Key\s+Equations|Principles)/i.test(line)) {
            currentSection = 'FORMULAS';
            currentEntity = null;
            continue;
        } else if (/^##\s*(?:\d+\.?\s*)?(?:Problem\s+Patterns|Patterns)/i.test(line)) {
            currentSection = 'PATTERNS';
            currentEntity = null;
            continue;
        } else if (/^##\s+/i.test(line)) {
            currentSection = null;
            currentEntity = null;
            continue;
        }

        if (currentSection === 'CONCEPTS') {
            const h3Match = line.match(/^###\s+([^\n]+)/);
            if (h3Match) {
                currentEntity = { name: h3Match[1].trim(), definition: '' };
                concepts.push(currentEntity);
            } else if (currentEntity) {
                if (line.startsWith('- Definition:')) {
                    currentEntity.definition = line.substring(13).trim();
                } else if (line.startsWith('- Rule:')) {
                    currentEntity.rule = line.substring(7).trim();
                } else if (!line.startsWith('- ') && line.length > 0) {
                    currentEntity.definition += (currentEntity.definition ? ' ' : '') + line;
                }
            } else if (line.startsWith('- **') && line.includes('**:')) {
                const m = line.match(/-\s*\*\*([^*]+)\*\*:\s*(.+)/);
                if (m) {
                    concepts.push({ name: m[1].trim(), definition: m[2].trim() });
                }
            }
        } else if (currentSection === 'FORMULAS') {
            const h3Match = line.match(/^###\s+([^\n]+)/);
            if (h3Match) {
                currentEntity = { name: h3Match[1].trim(), formula: '' };
                formulas.push(currentEntity);
            } else if (currentEntity) {
                if (line.startsWith('- Formula:')) {
                    currentEntity.formula = line.substring(10).replace(/^\$+|\$+$/g, '').trim();
                } else if (line.startsWith('- Scope:')) {
                    currentEntity.scope = line.substring(8).trim();
                } else if (line.startsWith('$$') && line.endsWith('$$')) {
                    currentEntity.formula = line.slice(2, -2).trim();
                }
            } else if (line.includes('$$') || (line.includes('$') && line.includes('='))) {
                const rawForm = line.replace(/^\d+[\.\)]\s*/, '').replace(/^\$+|\$+$/g, '').trim();
                formulas.push({ name: `Formula ${formulas.length + 1}`, formula: rawForm });
            }
        } else if (currentSection === 'PATTERNS') {
            const h3Match = line.match(/^###\s*(?:Pattern:\s*)?([^(]+)(?:\(([^)]+)\))?/);
            if (h3Match) {
                currentEntity = {
                    pattern_id: h3Match[2] ? h3Match[2].trim() : `pat-${patterns.length + 1}`,
                    title: h3Match[1].trim(),
                    decision_points: [],
                    common_traps: [],
                    error_categories: []
                };
                patterns.push(currentEntity);
            } else if (currentEntity) {
                if (line.startsWith('- Deep Structure:')) currentEntity.deep_structure = line.substring(17).trim();
                else if (line.startsWith('- Governing Method:')) currentEntity.governing_method = line.substring(19).trim();
                else if (line.startsWith('- Error Categories:')) currentEntity.error_categories = line.substring(19).split(',').map(s => s.trim()).filter(Boolean);
            }
        }
    }

    return { concepts, formulas, patterns };
}

/**
 * Resolves Python executable across Windows and POSIX virtual environments.
 */
function resolvePythonExecutable() {
    const isWin = process.platform === 'win32';
    const pyCandidates = [
        path.join(__dirname, '..', '.venv', isWin ? 'Scripts/python.exe' : 'bin/python'),
        path.join(__dirname, '..', '..', '..', '.venv', isWin ? 'Scripts/python.exe' : 'bin/python'),
        path.join(process.cwd(), '.venv', isWin ? 'Scripts/python.exe' : 'bin/python'),
        isWin ? 'python' : 'python3',
        'python'
    ];
    for (const cand of pyCandidates) {
        if (cand.includes('/') || cand.includes('\\')) {
            if (fs.existsSync(cand)) return cand;
        } else {
            return cand;
        }
    }
    return isWin ? 'python' : 'python3';
}

/**
 * Parses and ingests raw source from file or object into a Canonical Evidence Pack.
 */
function ingestSourceToEvidencePack(sourceInput, options = {}) {
    let rawSourceContent = '';
    let sourceId = options.source_id || 'src.study.generic';
    let subject = options.subject || 'General';
    let chapter = options.chapter || 'Overview';
    let sourceFixture = null;

    if (typeof sourceInput === 'string') {
        if (fs.existsSync(sourceInput) && fs.statSync(sourceInput).isFile()) {
            const fileExt = path.extname(sourceInput).toLowerCase();

            if (fileExt === '.pdf') {
                const extractorScript = path.join(__dirname, 'extract_pdf_source.py');
                const pythonPath = resolvePythonExecutable();

                try {
                    const pyArgs = [extractorScript, '--pdf', path.resolve(sourceInput), '--subject', subject, '--chapter', chapter];
                    const pageStart = options.page_start !== undefined ? options.page_start : options.pageStart;
                    const pageEnd = options.page_end !== undefined ? options.page_end : options.pageEnd;
                    if (pageStart !== undefined && pageStart !== null) {
                        pyArgs.push('--page-start', String(pageStart));
                    }
                    if (pageEnd !== undefined && pageEnd !== null) {
                        pyArgs.push('--page-end', String(pageEnd));
                    }
                    const stdout = execFileSync(pythonPath, pyArgs, {
                        encoding: 'utf8',
                        maxBuffer: 50 * 1024 * 1024,
                        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
                    });
                    sourceFixture = JSON.parse(stdout);
                    rawSourceContent = stdout;
                    sourceId = sourceFixture.source_provenance?.source_id || options.source_id || path.basename(sourceInput, '.pdf');
                    subject = sourceFixture.subject || options.subject || subject;
                    chapter = sourceFixture.chapter || options.chapter || chapter;
                } catch (pyErr) {
                    throw new Error(`PDF_EXTRACTION_ERROR: Failed to extract PDF source at ${sourceInput}: ${pyErr.message}`);
                }
            } else {
                const fileRaw = fs.readFileSync(sourceInput, 'utf8');

                if (fileExt === '.json') {
                    try {
                        sourceFixture = JSON.parse(fileRaw);
                        rawSourceContent = fileRaw;
                        sourceId = sourceFixture.source_id || options.source_id || path.basename(sourceInput, '.json');
                        subject = sourceFixture.subject || options.subject || subject;
                        chapter = sourceFixture.chapter || options.chapter || chapter;
                    } catch (e) {
                        throw new Error(`MALFORMED_SOURCE_JSON: Failed to parse JSON source at ${sourceInput}: ${e.message}`);
                    }
                } else {
                    rawSourceContent = fileRaw;
                    sourceId = options.source_id || path.basename(sourceInput, fileExt);
                }
            }
        } else {
            // Source input passed as raw string
            rawSourceContent = sourceInput;
        }
    } else if (typeof sourceInput === 'object' && sourceInput !== null) {
        sourceFixture = sourceInput;
        rawSourceContent = JSON.stringify(sourceInput, null, 2);
        sourceId = sourceFixture.source_id || options.source_id || 'src.fixture.in_memory';
        subject = sourceFixture.subject || options.subject || subject;
        chapter = sourceFixture.chapter || options.chapter || chapter;
    } else {
        throw new Error('UNSUPPORTED_SOURCE_INPUT: Source input must be a file path, string, or source object');
    }

    // 1. Normalize Source Text
    const normalizedText = normalizeSourceText(rawSourceContent);
    const sourceHash = computeSha256(normalizedText);

    // 2. Chunk Source (use existing chunks if provided by extractor, else structured/text segmentation)
    let chunks;
    if (sourceFixture && Array.isArray(sourceFixture.chunks) && sourceFixture.chunks.length > 0) {
        chunks = sourceFixture.chunks;
    } else if (sourceFixture && (sourceFixture.concepts || sourceFixture.master_formulas || sourceFixture.formulas || sourceFixture.problem_patterns || sourceFixture.source_question_inventory || sourceFixture.source_problems || sourceFixture.source_questions || sourceFixture.practice_problems || sourceFixture.practice_questions || sourceFixture.questions)) {
        chunks = segmentFixtureIntoChunks(sourceFixture, sourceId, options);
    } else {
        chunks = segmentSourceIntoChunks(normalizedText, sourceId, options);
    }

    // 3. Extract Structured Entities if source was a structured fixture
    const concepts = [];
    const formulas = [];
    const problemPatterns = [];
    const rawPracticeProblems = [];
    const visualAssets = [];
    let sourceInventory = null;

    if (sourceFixture) {
        if (Array.isArray(sourceFixture.concepts)) {
            concepts.push(...sourceFixture.concepts);
        }
        if (Array.isArray(sourceFixture.master_formulas || sourceFixture.formulas)) {
            formulas.push(...(sourceFixture.master_formulas || sourceFixture.formulas));
        }
        if (Array.isArray(sourceFixture.problem_patterns)) {
            problemPatterns.push(...sourceFixture.problem_patterns);
        }
        const rawProblems = (sourceFixture.source_question_inventory && Array.isArray(sourceFixture.source_question_inventory.questions))
            ? sourceFixture.source_question_inventory.questions
            : (sourceFixture.source_problems || sourceFixture.source_questions || sourceFixture.practice_problems || sourceFixture.practice_questions || sourceFixture.questions);
        if (Array.isArray(rawProblems)) {
            rawPracticeProblems.push(...rawProblems);
        }
        if (Array.isArray(sourceFixture.visual_assets || sourceFixture.diagrams)) {
            visualAssets.push(...(sourceFixture.visual_assets || sourceFixture.diagrams));
        }

        if (rawPracticeProblems.length > 0) {
            sourceInventory = buildSourceQuestionInventory(rawPracticeProblems, {
                subject,
                chapter,
                sourceId,
                sourceTitle: sourceFixture.source_provenance?.source_title || options.source_title
            });
        }
    } else {
        // Attempt to parse inventory items from markdown text
        const parsedItems = parseInventoryItemsFromMarkdownText(normalizedText);
        if (parsedItems.length > 0) {
            sourceInventory = buildSourceQuestionInventory(parsedItems, {
                subject,
                chapter,
                sourceId,
                sourceTitle: options.source_title
            });
            rawPracticeProblems.push(...sourceInventory.questions);
        }

        // Extract concepts, formulas, and patterns from markdown
        const extracted = extractMarkdownStructuredEntities(normalizedText);
        if (extracted.concepts.length > 0) concepts.push(...extracted.concepts);
        if (extracted.formulas.length > 0) formulas.push(...extracted.formulas);
        if (extracted.patterns.length > 0) problemPatterns.push(...extracted.patterns);

        // Retain declared pattern references from questions without synthesizing fake pedagogical deep structures
        if (problemPatterns.length === 0 && rawPracticeProblems.length > 0) {
            const seen = new Set();
            for (const q of rawPracticeProblems) {
                if (q.pattern_ref && !seen.has(q.pattern_ref)) {
                    seen.add(q.pattern_ref);
                    problemPatterns.push({
                        pattern_id: q.pattern_ref,
                        title: q.pattern_ref
                    });
                }
            }
        }
    }

    if (!sourceInventory) {
        sourceInventory = buildSourceQuestionInventory([], { subject, chapter, sourceId });
    }

    const evidencePackId = `evp.${subject.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}.${chapter.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}.v1`;

    // 4. Render Canonical Evidence Pack Markdown
    const mdLines = [];
    mdLines.push(`# Canonical Evidence Pack: ${chapter} (${subject})`);
    mdLines.push('');
    mdLines.push('## 1. Chapter Metadata & Provenance');
    mdLines.push(`- **Evidence Pack ID**: ${evidencePackId}`);
    mdLines.push(`- **Source ID**: ${sourceId}`);
    mdLines.push(`- **Source SHA-256**: \`${sourceHash}\``);
    mdLines.push(`- **Subject**: ${subject}`);
    mdLines.push(`- **Chapter**: ${chapter}`);
    mdLines.push(`- **Extracted Chunks**: ${chunks.length}`);
    mdLines.push(`- **Generated Timestamp**: ${new Date().toISOString()}`);
    mdLines.push('');

    mdLines.push('## 2. Granular Source Chunks Registry');
    for (const chk of chunks) {
        mdLines.push(`### Chunk [${chk.chunk_id}]`);
        mdLines.push(`- **Section**: "${chk.coordinates.section}"`);
        if (chk.coordinates.paragraph) mdLines.push(`- **Paragraph**: ${chk.coordinates.paragraph}`);
        if (chk.coordinates.line_start) mdLines.push(`- **Lines**: ${chk.coordinates.line_start}-${chk.coordinates.line_end}`);
        mdLines.push(`- **SHA-256**: \`${chk.chunk_hash}\``);
        mdLines.push('');
        mdLines.push('```text');
        mdLines.push(chk.content);
        mdLines.push('```');
        mdLines.push('');
    }

    if (concepts.length > 0) {
        mdLines.push('## 3. Extracted Concepts');
        for (const c of concepts) {
            mdLines.push(`### ${c.name || c.title || 'Concept'}`);
            mdLines.push(`- Definition: ${c.definition || ''}`);
            if (c.rule) mdLines.push(`- Rule: ${c.rule}`);
            mdLines.push('');
        }
    }

    if (formulas.length > 0) {
        mdLines.push('## 4. Master Formulas');
        for (const f of formulas) {
            mdLines.push(`### ${f.name || 'Formula'}`);
            mdLines.push(`- Formula: $${f.formula || f.latex || ''}$`);
            if (f.scope) mdLines.push(`- Scope: ${f.scope}`);
            mdLines.push('');
        }
    }

    if (problemPatterns.length > 0) {
        mdLines.push('## 5. Problem Pattern Archetypes');
        for (const p of problemPatterns) {
            mdLines.push(`### Pattern: ${p.title || p.pattern_id} (${p.pattern_id})`);
            if (p.family_id) mdLines.push(`- Family ID: ${p.family_id}`);
            if (p.deep_structure) mdLines.push(`- Deep Structure: ${p.deep_structure}`);
            if (p.governing_method) mdLines.push(`- Governing Method: ${p.governing_method}`);
            if (Array.isArray(p.decision_points) && p.decision_points.length > 0) {
                mdLines.push('- Decision Points:');
                for (const dp of p.decision_points) mdLines.push(`  - ${dp}`);
            }
            if (Array.isArray(p.common_traps) && p.common_traps.length > 0) {
                mdLines.push('- Common Traps:');
                for (const ct of p.common_traps) mdLines.push(`  - ${ct}`);
            }
            if (Array.isArray(p.error_categories) && p.error_categories.length > 0) {
                mdLines.push(`- Error Categories: ${p.error_categories.join(', ')}`);
            }
            mdLines.push('');
        }
    }

    if (sourceInventory && sourceInventory.questions.length > 0) {
        const inventoryOptions = problemPatterns.length > 0
            ? { sectionHeading: '## 6. Authentic Source Problems & PYQs' }
            : undefined;
        mdLines.push(renderInventoryToEvidenceMarkdown(sourceInventory, inventoryOptions));
    } else if (rawPracticeProblems.length > 0) {
        mdLines.push('## 6. Authentic Source Problems');
        for (const p of rawPracticeProblems) {
            mdLines.push(`### Problem: ${p.id || 'Item'}`);
            mdLines.push(`- Statement: ${p.question_text || p.statement || p.stem || p.question || p.prompt || ''}`);
            if (p.answer) mdLines.push(`- Answer: ${p.answer}`);
            mdLines.push('');
        }
    }

    const markdownText = mdLines.join('\n');
    const evidenceHash = computeSha256(markdownText);

    const evidencePack = {
        evidence_pack_id: evidencePackId,
        evidence_hash: evidenceHash,
        source_id: sourceId,
        source_hash: sourceHash,
        subject,
        chapter,
        chunks,
        concepts,
        formulas,
        problem_patterns: problemPatterns,
        source_question_inventory: sourceInventory,
        source_problems: sourceInventory.questions,
        practice_problems: sourceInventory.questions,
        visual_assets: visualAssets,
        markdown: markdownText,
        created_at: new Date().toISOString()
    };

    return evidencePack;
}

/**
 * Writes the canonical Evidence Pack markdown and provenance lock file to a target scratch directory.
 */
function persistEvidencePack(evidencePack, scratchDir) {
    if (!fs.existsSync(scratchDir)) {
        fs.mkdirSync(scratchDir, { recursive: true });
    }

    const mdPath = path.join(scratchDir, 'evidence-pack.md');
    fs.writeFileSync(mdPath, evidencePack.markdown, 'utf8');

    const provenancePath = path.join(scratchDir, 'provenance.json');
    const provenanceData = {
        evidence_pack_id: evidencePack.evidence_pack_id,
        evidence_hash: evidencePack.evidence_hash,
        source_id: evidencePack.source_id,
        source_hash: evidencePack.source_hash,
        subject: evidencePack.subject,
        chapter: evidencePack.chapter,
        chunk_count: evidencePack.chunks.length,
        timestamp: new Date().toISOString()
    };
    fs.writeFileSync(provenancePath, JSON.stringify(provenanceData, null, 2), 'utf8');

    return {
        markdownPath: mdPath,
        provenancePath: provenancePath
    };
}

module.exports = {
    normalizeSourceText,
    segmentSourceIntoChunks,
    segmentFixtureIntoChunks,
    ingestSourceToEvidencePack,
    persistEvidencePack
};

if (require.main === module) {
    const args = process.argv.slice(2);
    let sourcePath = null;
    let subject = 'General';
    let chapter = 'Overview';
    let scratchDir = path.join(__dirname, '../scratch');
    let pageStart = undefined;
    let pageEnd = undefined;

    for (let i = 0; i < args.length; i++) {
        if ((args[i] === '--source' || args[i] === '--pdf') && args[i + 1]) {
            sourcePath = args[i + 1];
            i++;
        } else if (args[i] === '--subject' && args[i + 1]) {
            subject = args[i + 1];
            i++;
        } else if (args[i] === '--chapter' && args[i + 1]) {
            chapter = args[i + 1];
            i++;
        } else if (args[i] === '--scratch' && args[i + 1]) {
            scratchDir = args[i + 1];
            i++;
        } else if (args[i] === '--page-start' && args[i + 1]) {
            pageStart = parseInt(args[i + 1], 10);
            i++;
        } else if (args[i] === '--page-end' && args[i + 1]) {
            pageEnd = parseInt(args[i + 1], 10);
            i++;
        }
    }

    if (!sourcePath) {
        console.error('Usage: node evidence_ingestion_engine.js --source <path-to-pdf-or-json-or-md> [--subject <subj>] [--chapter <chap>] [--scratch <dir>] [--page-start <n>] [--page-end <n>]');
        process.exit(1);
    }

    try {
        const evidencePack = ingestSourceToEvidencePack(sourcePath, { subject, chapter, page_start: pageStart, page_end: pageEnd });
        const persisted = persistEvidencePack(evidencePack, scratchDir);
        console.log(JSON.stringify({
            status: 'SUCCESS',
            evidence_pack_id: evidencePack.evidence_pack_id,
            evidence_hash: evidencePack.evidence_hash,
            chunks_count: evidencePack.chunks.length,
            concepts_count: evidencePack.concepts.length,
            formulas_count: evidencePack.formulas.length,
            questions_count: evidencePack.source_problems.length,
            markdown_path: persisted.markdownPath,
            provenance_path: persisted.provenancePath
        }, null, 2));
    } catch (err) {
        console.error(JSON.stringify({
            status: 'ERROR',
            error: err.message
        }, null, 2));
        process.exit(1);
    }
}

