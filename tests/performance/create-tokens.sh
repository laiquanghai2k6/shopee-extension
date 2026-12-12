#!/bin/bash
# Create 5 tokens for performance testing and save to tokens.json

API_URL="http://localhost:8000/api/v1"
TIMESTAMP=$(date +%s)

echo "🔧 Creating 5 test accounts..." >&2
echo "["

for i in {1..5}; do
  email="perftest_${TIMESTAMP}_${i}@test.com"
  password="test1234"
  
  # Register
  register_resp=$(curl -s -X POST "$API_URL/auth/register" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$email\",\"password\":\"$password\"}")
  
  # Login
  login_resp=$(curl -s -X POST "$API_URL/auth/login" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$email\",\"password\":\"$password\"}")
  
  token=$(echo "$login_resp" | jq -r '.access_token')
  
  if [ "$token" != "null" ] && [ -n "$token" ]; then
    echo "  { \"token\": \"$token\", \"shopId\": \"$((10000 + i))\", \"itemId\": \"$((20000 + i))\" }$([ $i -lt 5 ] && echo ',')"
    echo "  ✅ Created account $i/5" >&2
  else
    echo "  ❌ Failed to create account $i" >&2
    echo "  { \"token\": \"EXPIRED_TOKEN_RUN_create-tokens.sh\", \"shopId\": \"$((10000 + i))\", \"itemId\": \"$((20000 + i))\" }$([ $i -lt 5 ] && echo ',')"
  fi
  
  # Wait to avoid rate limit
  if [ $i -lt 5 ]; then
    echo "  Waiting 13s..." >&2
    sleep 13
  fi
done

echo "]"
echo "" >&2
echo "✅ Done! Tokens saved to tokens.json" >&2
echo "" >&2
echo "To use: ./create-tokens.sh > tokens.json" >&2
