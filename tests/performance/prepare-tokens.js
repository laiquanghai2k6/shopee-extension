// Script để tạo tokens trước - chạy 1 lần rồi save vào file
import http from 'k6/http';
import { sleep } from 'k6';

const BASE_URL = 'http://localhost:8000/api/v1';

export const options = {
  vus: 1,
  iterations: 1,
};

export default function () {
  const tokens = [];
  const numTokens = parseInt(__ENV.NUM_TOKENS || '20');
  
  console.log(`Creating ${numTokens} tokens...`);
  
  for (let i = 1; i <= numTokens; i++) {
    const email = `perf_user_${Date.now()}_${i}@test.com`;
    const password = 'test1234';
    
    // Register
    let res = http.post(`${BASE_URL}/auth/register`, JSON.stringify({
      email: email,
      password: password,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
    
    if (res.status !== 201 && res.status !== 409) {
      console.log(`Failed to register user ${i}: ${res.status}`);
      sleep(13);
      continue;
    }
    
    // Login
    res = http.post(`${BASE_URL}/auth/login`, JSON.stringify({
      email: email,
      password: password,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
    
    if (res.status !== 200) {
      console.log(`Failed to login user ${i}: ${res.status}`);
      sleep(13);
      continue;
    }
    
    const token = res.json('access_token');
    tokens.push({
      id: i,
      email: email,
      token: token,
      shopId: `${10000 + i}`,
      itemId: `${20000 + i}`,
    });
    
    console.log(`✅ Created user ${i}/${numTokens}`);
    
    // Wait to avoid rate limit (5 per 60s)
    if (i % 5 === 0 && i < numTokens) {
      console.log('  Waiting 60s for rate limit...');
      sleep(61);
    } else {
      sleep(1);
    }
  }
  
  console.log(`\n✅ Created ${tokens.length} tokens`);
  console.log('\nSave this JSON to tokens.json:');
  console.log(JSON.stringify(tokens, null, 2));
}
