require('dotenv').config();
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

/**
 * Check if an error is transient (network-level) and should be retried
 */
function isTransientError(error) {
  if (!error) return false;

  // Check for network-level errors
  const errorMessage = error.message || '';
  const errorCode = error.code || '';

  // ECONNRESET, ETIMEDOUT, and connection-related errors
  if (errorCode === 'ECONNRESET' || errorCode === 'ETIMEDOUT' ||
      errorCode === 'ECONNREFUSED' || errorCode === 'ENOTFOUND' ||
      errorMessage.includes('ECONNRESET') ||
      errorMessage.includes('read ECONNRESET') ||
      errorMessage.includes('write ECONNRESET')) {
    return true;
  }

  // HTTP status codes that might be transient
  if (error.response) {
    const status = error.response.status;
    // 401 Unauthorized (sometimes transient with providers), 408 Request Timeout, 429 Too Many Requests, 500+ server errors
    if (status === 401 || status === 408 || status === 429 || status >= 500) {
      return true;
    }
  }

  return false;
}

/**
 * Retry an async function with exponential backoff
 */
async function retryWithBackoff(fn, maxRetries = 3, baseDelay = 1000) {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (attempt < maxRetries && isTransientError(error)) {
        const delay = baseDelay * Math.pow(2, attempt); // Exponential backoff
        console.log(`Transient error detected (attempt ${attempt + 1}/${maxRetries + 1}): ${error.message}. Retrying in ${delay}ms...`);

        // Log retry attempt
        const retryLog = {
          timestamp: new Date().toISOString(),
          agent: 'autofix_together',
          event: 'retry_attempt',
          attempt: attempt + 1,
          maxRetries: maxRetries,
          error: error.message,
          delay: delay
        };
        const modelLogPath = path.join(__dirname, '..', 'ledger', 'model_calls.log');
        fs.appendFileSync(modelLogPath, JSON.stringify(retryLog) + '\n');

        await new Promise(resolve => setTimeout(resolve, delay));
      } else {
        break; // Either max retries reached or non-transient error
      }
    }
  }

  throw lastError;
}

const API_KEY = process.env.OPENROUTER_API_KEY;
const API_URL = process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';

/**
 * Normalize LLM response by removing Markdown code block formatting
 * Extracts raw code from responses wrapped in code blocks
 */
function normalizeCodeResponse(content) {
  if (!content || typeof content !== 'string') {
    return content;
  }

  let normalized = content.trim();

  // Remove markdown code blocks (```js/javascript/... ... ``` or ``` ... ```)
  const codeBlockMatch = normalized.match(/```(?:js|javascript|node|typescript)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    normalized = codeBlockMatch[1].trim();
  }

  return normalized;
}

async function callModel(code) {
  const prompt = `Here is vulnerable Node.js code:\n\n${code}\n\nGenerate a patched version that adds input sanitization to prevent command injection. Respond only with the complete patched code.`;
  try {
    const response = await retryWithBackoff(async () => {
      return await axios.post(API_URL, {
        model: process.env.OPENROUTER_MODEL || 'mistralai/devstral-2512:free',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: 1000
      }, {
        headers: {
          'Authorization': `Bearer ${API_KEY}`,
          'Content-Type': 'application/json'
        }
      });
    }, 3, 1000); // 3 retries, 1 second base delay

    const rawContent = response.data.choices[0].message.content.trim();
    const patchedCode = normalizeCodeResponse(rawContent);
    return { success: true, patchedCode };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function main() {
  const appPath = path.join(__dirname, '..', 'sandbox', 'app.js');
  const code = fs.readFileSync(appPath, 'utf8');

  const result = await callModel(code);
  const timestamp = new Date().toISOString();

  // Log to model_calls.log
  const modelLog = {
    timestamp,
    agent: 'autofix_together',
    prompt: `Patch code prompt...`,
    response: result.success ? result.patchedCode : null,
    success: result.success,
    error: result.success ? null : result.error
  };
  const modelLogPath = path.join(__dirname, '..', 'ledger', 'model_calls.log');
  fs.appendFileSync(modelLogPath, JSON.stringify(modelLog) + '\n');

  // Log to events.log
  const event = {
    time: timestamp,
    type: 'model_call',
    agent: 'autofix_together',
    success: result.success
  };
  const eventsPath = path.join(__dirname, '..', 'ledger', 'events.log');
  fs.appendFileSync(eventsPath, JSON.stringify(event) + '\n');

  if (result.success) {
    // Write patched code
    const patchedPath = path.join(__dirname, '..', 'sandbox', 'app.patched.js');
    fs.writeFileSync(patchedPath, result.patchedCode);
    console.log('Patched code generated by model and written to:', patchedPath);
  } else {
    // Fallback to deterministic script
    console.log('Model call failed, falling back to deterministic script');
    exec('node agents/autofix.js', { cwd: path.join(__dirname, '..') }, (error, stdout, stderr) => {
      if (error) console.error('Fallback error:', error);
      else console.log('Fallback success');
    });
  }
}

main().catch(console.error);
