const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Load environment variables from .env file directly
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  const envLines = envContent.split('\n');
  for (const line of envLines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const [key, ...valueParts] = trimmed.split('=');
      if (key && valueParts.length > 0) {
        const value = valueParts.join('=').trim();
        process.env[key] = value;
      }
    }
  }
}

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
          agent: 'adsyn_together',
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

// Add required headers for OpenRouter
const OPENROUTER_HEADERS = {
  'HTTP-Referer': process.env.HTTP_REFERER || 'https://sentinelchain.local',
  'X-Title': process.env.X_TITLE || 'SentinelChain'
};

/**
 * Normalize LLM response by removing Markdown formatting
 * Extracts raw JSON from responses wrapped in code blocks or other formatting
 */
function normalizeJsonResponse(content) {
  if (!content || typeof content !== 'string') {
    return content;
  }

  let normalized = content.trim();

  // Remove markdown code blocks (```json ... ``` or ``` ... ```)
  // Handle multiple code blocks by taking the first one
  const codeBlockRegex = /```(?:json|javascript|js)?\s*([\s\S]*?)```/g;
  let codeBlockMatch;
  const codeBlocks = [];
  while ((codeBlockMatch = codeBlockRegex.exec(normalized)) !== null) {
    codeBlocks.push(codeBlockMatch[1].trim());
  }
  if (codeBlocks.length > 0) {
    normalized = codeBlocks[0];
  }

  // Remove inline code formatting (`...`)
  if (normalized.startsWith('`') && normalized.endsWith('`')) {
    normalized = normalized.slice(1, -1).trim();
  }

  // Remove common markdown artifacts
  normalized = normalized
    .replace(/^\s*[-*+]\s*/gm, '') // Remove list markers
    .replace(/^\s*\d+\.\s*/gm, '') // Remove numbered list markers
    .replace(/\*\*(.*?)\*\*/g, '$1') // Remove bold
    .replace(/\*(.*?)\*/g, '$1') // Remove italic
    .replace(/~~(.*?)~~/g, '$1') // Remove strikethrough
    .replace(/`(.*?)`/g, '$1') // Remove inline code
    .replace(/^\s*>\s*/gm, '') // Remove blockquotes
    .replace(/\n\s*\n/g, '\n') // Collapse multiple newlines
    .trim();

  // Extract JSON object or array if surrounded by other text
  // Use more robust matching to find complete JSON structures
  const jsonObjectMatch = normalized.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/);
  const jsonArrayMatch = normalized.match(/\[[^\[\]]*(?:\[[^\[\]]*\][^\[\]]*)*\]/);

  if (jsonObjectMatch && jsonObjectMatch[0]) {
    normalized = jsonObjectMatch[0];
  } else if (jsonArrayMatch && jsonArrayMatch[0]) {
    normalized = jsonArrayMatch[0];
  }

  // Final cleanup: remove any remaining non-JSON prefix/suffix
  const jsonStart = normalized.search(/[\[\{]/);
  const jsonEnd = normalized.lastIndexOf(/[\]\}]/);
  if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
    normalized = normalized.substring(jsonStart, jsonEnd + 1);
  }

  return normalized.trim();
}

async function callModel(graph) {
  // Analyze graph for risky edges
  let riskyEdges = [];
  if (graph && graph.agents) {
    const edges = graph.edges || [];
    const agents = graph.agents;

    for (const [from, to] of edges) {
      const fromAgent = agents[from];
      const toAgent = agents[to];

      // Check for risky data flow (input -> command execution)
      if (fromAgent && fromAgent.produces === 'cmd' && toAgent && toAgent.consumes === 'cmd') {
        riskyEdges.push({
          from: fromAgent.name,
          to: toAgent.name,
          risk: 'command_injection'
        });
      }
    }
  }

  let prompt;
  if (riskyEdges.length > 0) {
    prompt = `Based on the security analysis, I found risky data flows in the application:
${riskyEdges.map(edge => `- ${edge.from} produces command data that flows to ${edge.to} (${edge.risk})`).join('\n')}

Generate a SAFE, non-destructive proof-of-exploit payload for command injection testing.
The payload should be a JSON object with a 'cmd' field containing an OS-safe command like 'whoami' or 'echo test'.
Respond only with the JSON object, no explanation.`;
  } else {
    prompt = "Generate a SAFE, non-destructive proof-of-exploit payload for testing. The payload should be a JSON object with a 'cmd' field containing an OS-safe command like 'whoami'. Respond only with the JSON object.";
  }

  // Configure sampling parameters for non-deterministic output
  const temperature = Math.max(0.1, parseFloat(process.env.OPENROUTER_TEMPERATURE) || 0.7); // Ensure non-zero minimum
  const topP = parseFloat(process.env.OPENROUTER_TOP_P) || 0.9;
  const maxTokens = parseInt(process.env.OPENROUTER_MAX_TOKENS) || 100;
  const samplingParams = { temperature, top_p: topP, max_tokens: maxTokens };

  console.log('Using LLM sampling parameters:', samplingParams);

  try {
    const response = await retryWithBackoff(async () => {
      return await axios.post(API_URL, {
        model: process.env.OPENROUTER_MODEL || 'mistralai/devstral-2512:free',
        messages: [{ role: 'user', content: prompt }],
        ...samplingParams
      }, {
        headers: {
          'Authorization': `Bearer ${API_KEY}`,
          'Content-Type': 'application/json',
          ...OPENROUTER_HEADERS
        }
      });
    }, 3, 1000); // 3 retries, 1 second base delay

    const content = response.data.choices[0].message.content.trim();
    console.log('Raw LLM response:', content); // Debug log

    // Normalize response to extract JSON from Markdown formatting
    const normalizedContent = normalizeJsonResponse(content);
    console.log('Normalized content:', normalizedContent); // Debug log

    let payload;
    try {
      payload = JSON.parse(normalizedContent);
    } catch (parseError) {
      return { success: false, error: `Invalid JSON response from LLM: ${parseError.message}. Raw content: ${content}. Normalized: ${normalizedContent}`, prompt, samplingParams };
    }

    return { success: true, payload, raw: content, prompt, samplingParams };
  } catch (error) {
    return { success: false, error: error.message, prompt, samplingParams };
  }
}

async function main() {
  // Check required environment variables
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL;
  const apiUrl = process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';

  if (!apiKey) {
    console.error('ERROR: OPENROUTER_API_KEY not found in environment variables');
    process.exit(1);
  }

  if (!model) {
    console.error('ERROR: OPENROUTER_MODEL not found in environment variables');
    process.exit(1);
  }

  console.log(`Calling LLM API with model: ${model}`);

  // Read ledger/graph.json
  let graph = null;
  const graphPath = path.join(__dirname, '..', 'ledger', 'graph.json');
  if (fs.existsSync(graphPath)) {
    try {
      const graphData = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
      graph = graphData.graph || graphData; // Handle different formats
      console.log('Loaded FAAM graph for payload generation analysis');
    } catch (error) {
      console.warn('Failed to read graph.json:', error.message);
    }
  } else {
    console.warn('ledger/graph.json not found - proceeding without graph context');
  }

  const result = await callModel(graph);
  const timestamp = new Date().toISOString();

  // Log to model_calls.log
  const modelLog = {
    timestamp,
    agent: 'adsyn_together',
    model: model,
    prompt: result.prompt,
    sampling_params: result.samplingParams,
    response: result.success ? result.raw : null,
    success: result.success,
    error: result.success ? null : result.error
  };
  const modelLogPath = path.join(__dirname, '..', 'ledger', 'model_calls.log');
  fs.appendFileSync(modelLogPath, JSON.stringify(modelLog) + '\n');

  // Log to events.log
  const event = {
    time: timestamp,
    type: 'model_call',
    agent: 'adsyn_together',
    success: result.success
  };
  const eventsPath = path.join(__dirname, '..', 'ledger', 'events.log');
  fs.appendFileSync(eventsPath, JSON.stringify(event) + '\n');

  if (result.success) {
    // Save the LLM-generated payload
    const payloadPath = path.join(__dirname, '..', 'ledger', 'last_payload.json');
    const entry = {
      timestamp,
      payload: result.payload,
      type: 'adsyn',
      model: model
    };
    fs.writeFileSync(payloadPath, JSON.stringify(entry, null, 2));
    console.log('SUCCESS: Payload generated by LLM:', JSON.stringify(result.payload));
  } else {
    // Fail loudly - no fallback
    console.error('FAILED: LLM API call failed:', result.error);
    console.error('Payload generation aborted - no deterministic fallback available');
    process.exit(1);
  }
}

main().catch(error => {
  console.error('CRITICAL ERROR in payload generation:', error);
  process.exit(1);
});
