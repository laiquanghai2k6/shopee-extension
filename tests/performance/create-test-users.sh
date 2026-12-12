#!/bin/bash
# Script to pre-create test users to avoid rate limiting during tests

API_URL="http://localhost:8000/api/v1"
OUTPUT_FILE="test-users.json"
NUM_USERS=${1:-20}

echo "🔧 Creating $NUM_USERS test users..."
echo "[" > "$OUTPUT_FILE"

for i in $(seq 1 $NUM_USERS); do
  email="perf_user_${i}_$(date +%s)@test.com"
  password="test1234"
  
  echo "  Creating user $i/$NUM_USERS..."
  
  # Register
  register_response=$(curl -s -X POST "$API_URL/auth/register" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$email\",\"password\":\"$password\"}")
  
  # Login
  login_response=$(curl -s -X POST "$API_URL/auth/login" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$email\",\"password\":\"$password\"}")
  
  token=$(echo "$login_response" | jq -r '.access_token')
  
  if [ "$token" != "null" ] && [ -n "$token" ]; then
    # Add to JSON file
    if [ $i -gt 1 ]; then
      echo "," >> "$OUTPUT_FILE"
    fi
    echo "  {\"id\": $i, \"email\": \"$email\", \"token\": \"$token\", \"shopId\": \"shop$i\", \"itemId\": \"item$i\"}" >> "$OUTPUT_FILE"
    echo "    ✅ User $i created"
  else
    echo "    ❌ Failed to create user $i"
  fi
  
  # Wait to avoid rate limit (5 requests per 60s, so ~12s per user)
  sleep 13
done

echo "]" >> "$OUTPUT_FILE"
echo "✅ Created test users. Tokens saved to $OUTPUT_FILE"
