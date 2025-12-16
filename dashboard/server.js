require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec, execSync } = require('child_process');

const app = express();
const port = 4000;

let isImporting = false;

app.use(express.json());
app.use('/', express.static(path.join(__dirname, 'public')));

// GET /api/report
app.get('/api/report', (req, res) => {
  const reportPath = path.join(__dirname, '..', 'ledger', 'report.json');
  if (fs.existsSync(reportPath)) {
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    res.json(report);
  } else {
    res.status(404).json({ error: 'Report not found' });
  }
});

// GET /api/events
app.get('/api/events', (req, res) => {
  const eventsPath = path.join(__dirname, '..', 'ledger', 'events.log');
  if (fs.existsSync(eventsPath)) {
    const events = fs.readFileSync(eventsPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    res.json(events);
  } else {
    res.json([]);
  }
});

// POST /api/coderabbit
app.post('/api/coderabbit', (req, res) => {
  exec('node agents/coderabbit_request.js', { cwd: path.join(__dirname, '..') }, (error, stdout, stderr) => {
    if (error) {
      res.json({ success: false, error: error.message, stderr });
    } else {
      res.json({ success: true, stdout, stderr });
    }
  });
});

// POST /api/import-repo
app.post('/api/import-repo', (req, res) => {
  if (isImporting) {
    return res.status(400).json({ ok: false, error: 'Import already in progress' });
  }
  try {
    const { repo } = req.body;
    if (!repo) {
      return res.status(400).json({ ok: false, error: 'Repository is required' });
    }

    // Parse repo input: handle both "owner/repo" and "https://github.com/owner/repo"
    let owner, repoName;
    if (repo.includes('/')) {
      if (repo.startsWith('https://github.com/')) {
        const urlParts = repo.replace('https://github.com/', '').split('/');
        owner = urlParts[0];
        repoName = urlParts[1];
      } else {
        [owner, repoName] = repo.split('/');
      }
    } else {
      return res.status(400).json({ ok: false, error: 'Invalid repository format. Use owner/repo or full GitHub URL' });
    }

    if (!owner || !repoName) {
      return res.status(400).json({ ok: false, error: 'Invalid repository format' });
    }

  const repoPath = path.join(os.tmpdir(), 'sentinelchain-repos', owner, repoName);
  const cloneUrl = `https://github.com/${owner}/${repoName}.git`;

  isImporting = true;

  // Remove existing repo if it exists (allow re-import)
  if (fs.existsSync(repoPath)) {
    let cleanupSuccess = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        // Use system commands for more reliable deletion on Windows
        const isWindows = process.platform === 'win32';
        const deleteCommand = isWindows ? `cmd /c rmdir /s /q "${repoPath}"` : `rm -rf "${repoPath}"`;
        execSync(deleteCommand, { stdio: 'inherit' }); // Show output for debugging
        cleanupSuccess = true;
        break;
      } catch (cleanupError) {
        console.error(`Cleanup attempt ${attempt} failed:`, cleanupError.message);
        if (attempt < 3) {
          // Wait 1 second before retry
          const start = Date.now();
          while (Date.now() - start < 1000) {}
        }
      }
    }
    if (!cleanupSuccess) {
      return res.status(500).json({ ok: false, error: 'Failed to clean up existing repository after multiple attempts' });
    }
  }

    exec(`git clone --depth 1 ${cloneUrl} "${repoPath}"`, { cwd: path.join(__dirname, '..') }, (error, stdout, stderr) => {
      try {
        if (error) {
          return res.status(500).json({ ok: false, error: error.message || 'Import failed' });
        } else {
          // Update last_import.json
          const importData = {
            owner,
            repo: repoName,
            path: repoPath,
            imported_at: new Date().toISOString()
          };
          fs.writeFileSync(path.join(__dirname, '..', 'ledger', 'last_import.json'), JSON.stringify(importData, null, 2));
          return res.json({ ok: true, owner, repo: repoName, path: repoPath });
        }
      } catch (execError) {
        console.error('Error in exec callback:', execError);
        return res.status(500).json({ ok: false, error: 'Import failed' });
      } finally {
        isImporting = false;
      }
    });
  } catch (error) {
    console.error('Error in /api/import-repo:', error);
    isImporting = false;
    return res.status(500).json({ ok: false, error: error.message || 'Import failed' });
  }
});

// POST /api/run-stage
app.post('/api/run-stage', (req, res) => {
  const { stage } = req.body;
  let command;
  switch (stage) {
    case 'faam':
      command = 'node orchestrator/faam.js';
      break;
    case 'gen_payload':
      command = 'node agents/adsyn_together.js';
      break;
    case 'run_attack':
      command = 'node agents/red.js';
      break;
    case 'autofix':
      command = 'node agents/autofix.js';
      break;
    case 'export_report':
      command = 'node ledger/export.js && node ledger/export_html.js';
      break;
    default:
      return res.status(400).json({ error: 'Invalid stage' });
  }

  exec(command, { cwd: path.join(__dirname, '..') }, (error, stdout, stderr) => {
    if (error) {
      res.json({ success: false, error: error.message, stderr });
    } else {
      res.json({ success: true, stdout, stderr });
    }
  });
});

app.listen(port, () => {
  console.log(`Dashboard listening on http://localhost:${port}`);
});
