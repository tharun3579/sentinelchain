const fs = require('fs');
const path = require('path');

/**
 * Repository-agnostic AutoFix cleanup agent
 * Removes duplicated helper logic from AutoFix outputs while preserving security guarantees
 */

function findDuplicatedFunctions(code) {
  // Find all function definitions - handle multiline properly
  const lines = code.split('\n');
  const functions = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const funcMatch = line.match(/^function\s+(\w+)\s*\([^)]*\)\s*\{/);

    if (funcMatch) {
      const funcName = funcMatch[1];
      const startLine = i;

      // Find the matching closing brace
      let braceCount = 0;
      let endLine = startLine;

      for (let j = startLine; j < lines.length; j++) {
        braceCount += (lines[j].match(/\{/g) || []).length;
        braceCount -= (lines[j].match(/\}/g) || []).length;

        if (braceCount === 0) {
          endLine = j;
          break;
        }
      }

      // Extract the full function text
      const funcText = lines.slice(startLine, endLine + 1).join('\n');

      // Check if this function already exists
      const existing = functions.find(f => f.name === funcName && f.text === funcText);
      if (existing) {
        existing.count++;
        existing.positions.push(startLine);
      } else {
        functions.push({
          name: funcName,
          text: funcText,
          count: 1,
          positions: [startLine]
        });
      }

      i = endLine;
    } else {
      i++;
    }
  }

  return functions.filter(f => f.count > 1);
}

function removeDuplicates(code, duplicates) {
  const lines = code.split('\n');

  // Sort by position (reverse order to maintain correct indices)
  duplicates.sort((a, b) => b.positions[0] - a.positions[0]);

  for (const duplicate of duplicates) {
    // Keep the first occurrence, remove subsequent ones
    for (let i = duplicate.positions.length - 1; i > 0; i--) {
      const startLine = duplicate.positions[i];
      const funcTextLines = duplicate.text.split('\n');
      const endLine = startLine + funcTextLines.length - 1;

      // Remove the duplicate function (including trailing newline if present)
      if (endLine + 1 < lines.length && lines[endLine + 1] === '') {
        lines.splice(startLine, funcTextLines.length + 1);
      } else {
        lines.splice(startLine, funcTextLines.length);
      }
    }
  }

  return lines.join('\n');
}

function cleanAutoFixDuplicates(filePath) {
  if (!fs.existsSync(filePath)) {
    console.log(`File not found: ${filePath}`);
    return false;
  }

  console.log(`Analyzing ${filePath} for duplicated helper logic...`);

  const originalCode = fs.readFileSync(filePath, 'utf8');
  const duplicates = findDuplicatedFunctions(originalCode);

  if (duplicates.length === 0) {
    console.log('No duplicated functions found.');
    return false;
  }

  console.log(`Found ${duplicates.length} duplicated function(s):`);
  duplicates.forEach(duplicate => {
    console.log(`- ${duplicate.name} (duplicated ${duplicate.count} times)`);
  });

  const cleanedCode = removeDuplicates(originalCode, duplicates);

  // Verify the cleaned code still has the function
  const remainingDuplicates = findDuplicatedFunctions(cleanedCode);
  if (remainingDuplicates.length > 0) {
    console.error('ERROR: Cleaning failed - duplicates still remain');
    return false;
  }

  // Check that at least one instance of each function remains
  for (const duplicate of duplicates) {
    if (!cleanedCode.includes(`function ${duplicate.name}`)) {
      console.error(`ERROR: Function ${duplicate.name} was completely removed during cleanup`);
      return false;
    }
  }

  fs.writeFileSync(filePath, cleanedCode);
  console.log(`✅ Cleaned ${duplicates.length} duplicated function(s) from ${filePath}`);
  return true;
}

function findAutoFixOutputs(basePath) {
  const outputs = [];

  // Check for common AutoFix output patterns
  const patterns = [
    'app.patched.js',
    'patched.js',
    '**/*.patched.js',
    '**/*.patched.*'
  ];

  function scanDirectory(dir) {
    if (!fs.existsSync(dir)) return;

    const items = fs.readdirSync(dir);
    for (const item of items) {
      const fullPath = path.join(dir, item);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory() && !item.startsWith('.') && item !== 'node_modules') {
        scanDirectory(fullPath);
      } else if (stat.isFile()) {
        // Check if this looks like an AutoFix output
        if (item.includes('patched') || item.includes('fixed') || item.includes('autofix')) {
          outputs.push(fullPath);
        }
      }
    }
  }

  scanDirectory(basePath);
  return outputs;
}

// Main execution
function main() {
  const targetPath = process.argv[2] || path.join(__dirname, '..', 'sandbox');

  console.log(`🔍 Scanning for AutoFix outputs in: ${targetPath}`);

  const outputFiles = findAutoFixOutputs(targetPath);

  if (outputFiles.length === 0) {
    console.log('No AutoFix output files found.');
    return;
  }

  console.log(`Found ${outputFiles.length} potential AutoFix output file(s):`);
  outputFiles.forEach(file => console.log(`- ${file}`));

  let cleanedCount = 0;
  for (const file of outputFiles) {
    if (cleanAutoFixDuplicates(file)) {
      cleanedCount++;
    }
  }

  if (cleanedCount > 0) {
    console.log(`\n✅ Successfully cleaned ${cleanedCount} file(s)`);

    // Log to events
    const event = {
      time: new Date().toISOString(),
      type: 'autofix_cleanup_completed',
      files_processed: outputFiles.length,
      files_cleaned: cleanedCount,
      target_path: targetPath
    };
    const eventsPath = path.join(__dirname, '..', 'ledger', 'events.log');
    fs.appendFileSync(eventsPath, JSON.stringify(event) + '\n');
  } else {
    console.log('\nℹ️ No cleanup needed - all files are clean');
  }
}

if (require.main === module) {
  main();
}

module.exports = { cleanAutoFixDuplicates, findAutoFixOutputs };
