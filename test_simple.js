const axios = require('axios');
const fs = require('fs');
const path = require('path');

async function testSimple() {
  // Read .env file directly
  const envPath = path.join(__dirname, '.env');
  const envContent = fs.readFileSync(envPath, 'utf8');
  const apiKeyMatch = envContent.match(/OPENROUTER_API_KEY=(.+)/);
  const API_KEY = apiKeyMatch ? apiKeyMatch[1].trim() : null;

  const API_URL = 'https://openrouter.ai/api/v1/chat/completions';

  console.log('API_KEY from .env file:', API_KEY);
  console.log('Testing with key:', API_KEY.substring(0, 15) + '...' + API_KEY.slice(-10));

  try {
    const response = await axios.post(API_URL, {
      model: "meta-llama/llama-3.2-3b-instruct:free",
      messages: [{ role: "user", content: "Say 'hello'" }],
      max_tokens: 10
    }, {
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://test.local',
        'X-Title': 'Test'
      },
      timeout: 10000
    });

    console.log('SUCCESS:', response.data.choices[0].message.content);
  } catch (error) {
    console.error('ERROR:', error.response?.status, error.response?.data || error.message);
  }
}

testSimple();
