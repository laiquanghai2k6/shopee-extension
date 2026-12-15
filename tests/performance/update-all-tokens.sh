#!/bin/bash
# Update ALL test scripts with tokens from tokens.json

if [ ! -f "tokens.json" ]; then
  echo "❌ Error: tokens.json not found!"
  echo "Run: ./create-tokens.sh > tokens.json"
  exit 1
fi

echo "📖 Reading tokens from tokens.json..."

# Read tokens.json and format as JavaScript const
TOKENS_CONTENT=$(cat tokens.json)

# Create the TOKENS constant
TOKENS_JS="const TOKENS = ${TOKENS_CONTENT};"

echo "🔧 Updating test scripts..."

FILES="load-test-short.js stress-test-short.js spike-test.js soak-test-short.js soak-test.js scalability-test.js stress-test.js"

for file in $FILES; do
  if [ -f "$file" ]; then
    # Find and replace the TOKENS constant using perl
    perl -i -p0e 's/const TOKENS = \[[^\]]*\];/'"$(echo "$TOKENS_JS" | sed 's/[\/&]/\\&/g' | sed ':a;N;$!ba;s/\n/\\n/g')"'/s' "$file" 2>/dev/null
    
    if [ $? -eq 0 ]; then
      echo "  ✅ Updated $file"
    else
      echo "  ⚠️  Skipped $file (may already be updated)"
    fi
  else
    echo "  ⚠️  $file not found"
  fi
done

echo ""
echo "✅ All scripts updated from tokens.json!"
echo ""
echo "📋 Token expiry:"
TOKEN_TIME=$(stat -f "%Sm" -t "%Y-%m-%d %H:%M:%S" tokens.json 2>/dev/null || stat -c "%y" tokens.json 2>/dev/null | cut -d'.' -f1)
echo "  Created: $TOKEN_TIME"
echo "  Expires: ~1 hour from creation"
echo ""
echo "⚠️  If tokens are > 1 hour old, run: ./create-tokens.sh > tokens.json"
