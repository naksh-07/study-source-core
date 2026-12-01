#!/usr/bin/env node
/**
 * Beautiful Markdown V2 — LaTeX Math Delimiter Validator
 *
 * Validates LaTeX math syntax integrity:
 *  1. Matching display math delimiters $$ ... $$ (even count per document)
 *  2. Unclosed inline math $ on same line
 *  3. Empty math blocks ($$$$, $ $)
 *  4. Display math open at EOF
 *
 * Scope: Syntax integrity only. Does NOT validate mathematical correctness.
 */

const fs = require('fs');
const path = require('path');

function maskInlineCodeSpans(line) {
  let result = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let bs = 0;
      for (let k = i - 1; k >= 0 && line[k] === '\\'; k--) bs++;
      if (bs % 2 === 0) {
        let tickCount = 0;
        while (i + tickCount < line.length && line[i + tickCount] === '`') tickCount++;
        const closer = '`'.repeat(tickCount);
        let searchPos = i + tickCount;
        let closeIdx = -1;
        while (searchPos < line.length) {
          const idx = line.indexOf(closer, searchPos);
          if (idx === -1) break;
          const beforeOk = idx === 0 || line[idx - 1] !== '`';
          const afterOk = idx + tickCount >= line.length || line[idx + tickCount] !== '`';
          if (beforeOk && afterOk) {
            closeIdx = idx;
            break;
          }
          searchPos = idx + 1;
        }
        if (closeIdx !== -1) {
          result += ' '.repeat((closeIdx + tickCount) - i);
          i = closeIdx + tickCount;
          continue;
        }
        result += closer;
        i += tickCount;
        continue;
      }
    }
    result += line[i];
    i++;
  }
  return result;
}

function validateLatexContent(content, filePath = 'content.md', options = {}) {
  let effectiveOptions = options;
  let effectivePath = filePath;
  if (typeof filePath === 'object' && filePath !== null) {
    effectiveOptions = filePath;
    effectivePath = 'content.md';
  }
  if (typeof content !== 'string') {
    return {
      isValid: false,
      issues: ['Content must be a non-null string'],
      warnings: [],
      metrics: { totalDisplayBlocks: 0, totalInlineSpans: 0, totalMathElements: 0 }
    };
  }
  const lines = content.split(/\r?\n/);
  const issues = [];
  const warnings = [];

  let inCodeFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inDisplayMath = false;
  let displayMathStartLine = -1;
  let displayMathCount = 0;
  let inlineMathCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Code fence tracking (skip math inside code blocks)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const char = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!inCodeFence) {
        inCodeFence = true;
        fenceChar = char;
        fenceLen = len;
      } else if (char === fenceChar && len >= fenceLen) {
        inCodeFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    if (inCodeFence) continue;

    // Process display math $$ — mask inline code spans first so `$$` in code is ignored
    let pos = 0;
    let workLine = maskInlineCodeSpans(rawLine);

    while (pos < workLine.length) {
      const ddIdx = workLine.indexOf('$$', pos);
      if (ddIdx === -1) break;

      if (!inDisplayMath) {
        inDisplayMath = true;
        displayMathStartLine = lineNum;
        displayMathCount++;
        pos = ddIdx + 2;

        // Check if it closes on the same line
        const closeIdx = workLine.indexOf('$$', pos);
        if (closeIdx !== -1) {
          const inner = workLine.substring(pos, closeIdx).trim();
          if (inner.length === 0) {
            warnings.push(`Line ${lineNum}: Empty display math block $$$$ (zero content).`);
          }
          inDisplayMath = false;
          pos = closeIdx + 2;
        }
      } else {
        // Closing $$
        inDisplayMath = false;
        pos = ddIdx + 2;
      }
    }

    // Process inline math $ (skip inside active display math spans)
    if (!inDisplayMath) {
      // Mask inline code spans (`...`), then replace escaped \$ and $$ to avoid false positives on literal dollars
      const lineForInline = maskInlineCodeSpans(rawLine).replace(/\\\$/g, '\x01\x01').replace(/\$\$/g, '\x00\x00');
      let inInline = false;
      let inlineStart = -1;

      for (let j = 0; j < lineForInline.length; j++) {
        if (lineForInline[j] === '$') {
          if (!inInline) {
            inInline = true;
            inlineStart = j;
          } else {
            inInline = false;
            const inner = lineForInline.substring(inlineStart + 1, j).trim();
            if (inner.length === 0) {
              warnings.push(`Line ${lineNum}: Empty inline math block $...$ (zero content).`);
            }
            inlineMathCount++;
          }
        }
      }

      if (inInline) {
        issues.push(`Line ${lineNum}: Unclosed inline math delimiter $. Inline math must open and close on the same line.`);
      }
    }
  }

  // Unclosed display math at EOF
  if (inDisplayMath) {
    issues.push(`Line ${displayMathStartLine}: Unclosed display math block $$ — not closed before EOF.`);
  }

  // Report
  const fileName = path.basename(effectivePath);
  if (!effectiveOptions.silent) {
    console.log('======================================================');
    console.log(`  LATEX MATH VALIDATOR: ${fileName}`);
    console.log('======================================================');
    console.log(`Display math blocks ($$...$$): ${displayMathCount}`);
    console.log(`Inline math blocks ($...$):    ${inlineMathCount}`);
    console.log('------------------------------------------------------');

    if (issues.length > 0) {
      console.log(`❌ LATEX ISSUES (${issues.length}):`);
      issues.forEach(iss => console.log(`  - [ERROR] ${iss}`));
    }
    if (warnings.length > 0) {
      console.log(`⚠️  WARNINGS (${warnings.length}):`);
      warnings.forEach(w => console.log(`  - [WARN]  ${w}`));
    }
    if (issues.length === 0 && warnings.length === 0) {
      console.log('✅ ALL LATEX MATH DELIMITERS VALID.');
    } else if (issues.length === 0) {
      console.log('✅ LATEX VALID WITH WARNINGS.');
    }
    console.log('======================================================\n');
  }

  return { displayMathCount, inlineMathCount, issues, warnings, passed: issues.length === 0, isValid: issues.length === 0 };
}

function validateLatex(filePath, options = {}) {
  if (!fs.existsSync(filePath)) {
    const msg = `[ERROR] File not found: ${filePath}`;
    if (require.main === module) {
      console.error(msg);
      process.exit(1);
    }
    return {
      displayMathCount: 0,
      inlineMathCount: 0,
      issues: [msg],
      warnings: [],
      passed: false,
      isValid: false
    };
  }

  const content = fs.readFileSync(filePath, 'utf8');
  return validateLatexContent(content, filePath, options);
}

/**
 * Validates formula syntax, brace balancing, environment pairing, and notation safety.
 */
function validateFormulaSyntax(text, context = 'inline') {
  const errors = [];
  const warnings = [];
  if (typeof text !== 'string') return { isValid: false, errors: ['Formula text must be a string'], warnings };
  if (!text.trim()) return { isValid: true, errors, warnings };

  // 1. Check matching curly braces { } (ignoring escaped \{ and \})
  let braceDepth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' && (i === 0 || text[i - 1] !== '\\')) braceDepth++;
    else if (text[i] === '}' && (i === 0 || text[i - 1] !== '\\')) {
      braceDepth--;
      if (braceDepth < 0) {
        errors.push(`Extra closing brace '}' in formula: "${text}"`);
        break;
      }
    }
  }
  if (braceDepth > 0) {
    errors.push(`Unclosed opening brace '{' in formula: "${text}"`);
  }

  // 2. Check matching \begin{env} and \end{env} with LIFO stack
  const envTokenRegex = /\\(begin|end)\{([a-zA-Z0-9*]+)\}/g;
  const envStack = [];
  let tokenMatch;
  while ((tokenMatch = envTokenRegex.exec(text)) !== null) {
    const [, type, name] = tokenMatch;
    if (type === 'begin') {
      envStack.push(name);
    } else {
      if (envStack.length === 0) {
        errors.push(`LaTeX environment \\end{${name}} without corresponding \\begin{...}`);
      } else {
        const last = envStack.pop();
        if (last !== name) {
          errors.push(`LaTeX environment mismatch: \\begin{${last}} closed by \\end{${name}}`);
        }
      }
    }
  }
  while (envStack.length > 0) {
    errors.push(`Unclosed LaTeX environment: \\begin{${envStack.pop()}}`);
  }

  // 3. Check for unescaped HTML characters inside LaTeX math spans (< or > without spacing/command)
  if (/[^\\][<>]/.test(text) && !text.includes('\\lt') && !text.includes('\\gt') && !text.includes(' < ') && !text.includes(' > ') && !text.includes('<=') && !text.includes('>=')) {
    warnings.push(`Possible unescaped angle bracket in math formula: "${text}". Prefer '\\lt', '\\gt', '\\le', '\\ge' or space separation.`);
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings
  };
}

if (require.main === module) {
  const [,, filePath] = process.argv;
  if (!filePath) {
    console.log('Usage: node latex_validator.js <path-to-markdown-file>');
    process.exit(1);
  }
  const result = validateLatex(path.resolve(filePath));
  process.exit(result.passed ? 0 : 1);
}

module.exports = {
  validateLatex,
  validateLatexContent,
  validateFormulaSyntax
};

