#!/bin/bash
# Security Testing Script - Manual Tests
# Week 15 - Shopee Review Analyzer API

API_BASE="http://localhost:8000/api/v1"

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Test counter
TOTAL_TESTS=0
PASSED_TESTS=0
FAILED_TESTS=0

test_result() {
    TOTAL_TESTS=$((TOTAL_TESTS + 1))
    if [ "$1" = "PASS" ]; then
        echo -e "${GREEN}✓ PASS${NC}: $2"
        PASSED_TESTS=$((PASSED_TESTS + 1))
    else
        echo -e "${RED}✗ FAIL${NC}: $2"
        FAILED_TESTS=$((FAILED_TESTS + 1))
        if [ -n "$3" ]; then
            echo -e "  ${YELLOW}Expected: $3${NC}"
            echo -e "  ${YELLOW}Got: $4${NC}"
        fi
    fi
}

echo "========================================="
echo "Security Testing - Shopee Review API"
echo "========================================="
echo ""

###############################################################################
# 1. AUTHENTICATION & AUTHORIZATION TESTS
###############################################################################

echo "=== 1. Authentication & Authorization ==="
echo ""

# Test 1.1: Register with valid credentials
echo "Test 1.1: Register with valid email and password (8+ chars)"
RESPONSE=$(curl -s -X POST "$API_BASE/auth/register" \
    -H "Content-Type: application/json" \
    -d '{"email":"sectest001@test.com","password":"SecurePass123"}')
STATUS=$(echo $RESPONSE | jq -r '.user.email // .title // empty')
if [[ "$STATUS" == "sectest001@test.com" ]] || [[ "$STATUS" == "Conflict" ]]; then
    test_result "PASS" "Valid registration (201 or 409 if exists)"
    TOKEN=$(echo $RESPONSE | jq -r '.access_token // empty')
else
    test_result "FAIL" "Valid registration should succeed" "201 or 409" "$RESPONSE"
fi

# Test 1.2: Password too short
echo ""
echo "Test 1.2: Register with password < 8 characters (should fail)"
RESPONSE=$(curl -s -X POST "$API_BASE/auth/register" \
    -H "Content-Type: application/json" \
    -d '{"email":"sectest002@test.com","password":"short"}')
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "422" ]]; then
    test_result "PASS" "Password too short rejected (422)"
else
    test_result "FAIL" "Should reject password < 8 chars" "422" "$STATUS"
fi

# Test 1.3: Invalid email format
echo ""
echo "Test 1.3: Register with invalid email format"
RESPONSE=$(curl -s -X POST "$API_BASE/auth/register" \
    -H "Content-Type: application/json" \
    -d '{"email":"notanemail","password":"SecurePass123"}')
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "422" ]]; then
    test_result "PASS" "Invalid email rejected (422)"
else
    test_result "FAIL" "Should reject invalid email" "422" "$STATUS"
fi

# Test 1.4: SQL Injection in email
echo ""
echo "Test 1.4: SQL Injection attempt in email field"
RESPONSE=$(curl -s -X POST "$API_BASE/auth/register" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"admin'--@test.com\",\"password\":\"SecurePass123\"}")
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "422" ]] || [[ $(echo $RESPONSE | jq -r '.user.email // empty') == "admin'--@test.com" ]]; then
    test_result "PASS" "SQL injection handled safely"
else
    test_result "FAIL" "SQL injection should be rejected or escaped" "422 or safe handling" "$RESPONSE"
fi

# Test 1.5: Login with valid credentials
echo ""
echo "Test 1.5: Login with valid credentials"
RESPONSE=$(curl -s -X POST "$API_BASE/auth/login" \
    -H "Content-Type: application/json" \
    -d '{"email":"sectest001@test.com","password":"SecurePass123"}')
TOKEN=$(echo $RESPONSE | jq -r '.access_token // empty')
if [[ -n "$TOKEN" ]] && [[ "$TOKEN" != "null" ]]; then
    test_result "PASS" "Login successful, token received"
else
    test_result "FAIL" "Login should return access_token" "JWT token" "$RESPONSE"
fi

# Test 1.6: Login with wrong password
echo ""
echo "Test 1.6: Login with wrong password"
RESPONSE=$(curl -s -X POST "$API_BASE/auth/login" \
    -H "Content-Type: application/json" \
    -d '{"email":"sectest001@test.com","password":"WrongPassword"}')
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "401" ]]; then
    test_result "PASS" "Wrong password rejected (401)"
else
    test_result "FAIL" "Should reject wrong password" "401" "$STATUS"
fi

# Test 1.7: Access protected endpoint without token
echo ""
echo "Test 1.7: Access protected endpoint without Bearer token"
RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
    -H "Content-Type: application/json" \
    -d '{"reviews":[]}')
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "401" ]]; then
    test_result "PASS" "No token rejected (401)"
else
    test_result "FAIL" "Should require Bearer token" "401" "$STATUS"
fi

# Test 1.8: Access with invalid token
echo ""
echo "Test 1.8: Access with invalid JWT token"
RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer invalid.jwt.token" \
    -d '{"reviews":[]}')
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "401" ]]; then
    test_result "PASS" "Invalid token rejected (401)"
else
    test_result "FAIL" "Should reject invalid token" "401" "$STATUS"
fi

# Test 1.9: Access with malformed token
echo ""
echo "Test 1.9: Access with malformed Bearer header"
RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
    -H "Content-Type: application/json" \
    -H "Authorization: InvalidFormat" \
    -d '{"reviews":[]}')
STATUS=$(echo $RESPONSE | jq -r '.status // empty')
if [[ "$STATUS" == "401" ]]; then
    test_result "PASS" "Malformed auth header rejected (401)"
else
    test_result "FAIL" "Should reject malformed auth" "401" "$STATUS"
fi

###############################################################################
# 2. INPUT VALIDATION & INJECTION TESTS
###############################################################################

echo ""
echo "=== 2. Input Validation & Injection ==="
echo ""

# Test 2.1: XSS in review comment
echo "Test 2.1: XSS attempt in review comment"
if [[ -n "$TOKEN" ]]; then
    RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN" \
        -d "{\"reviews\":[{\"shop_id\":\"10001\",\"item_id\":\"20001\",\"rating_id\":\"1\",\"rating_star\":5,\"comment\":\"<script>alert('XSS')</script>\",\"author_username\":\"test\",\"ctime\":1234567890,\"has_media\":false,\"like_count\":0,\"variation\":null}]}")
    STATUS=$(echo $RESPONSE | jq -r '.status // empty')
    if [[ "$STATUS" == "" ]] && [[ $(echo $RESPONSE | jq -r '.accepted // empty') != "" ]]; then
        test_result "PASS" "XSS content accepted but stored safely (JSON API)"
    else
        test_result "FAIL" "XSS handling unclear" "200 or 422" "$RESPONSE"
    fi
else
    test_result "FAIL" "No valid token available for XSS test" "Need token" "N/A"
fi

# Test 2.2: SQL Injection in product ID
echo ""
echo "Test 2.2: SQL Injection in product ID parameter"
if [[ -n "$TOKEN" ]]; then
    RESPONSE=$(curl -s -X GET "$API_BASE/products/1'%20OR%20'1'='1/reviews" \
        -H "Authorization: Bearer $TOKEN")
    STATUS=$(echo $RESPONSE | jq -r '.status // empty')
    if [[ "$STATUS" == "422" ]] || [[ "$STATUS" == "400" ]]; then
        test_result "PASS" "SQL injection in URL rejected (422 or 400)"
    else
        test_result "FAIL" "Should reject SQL injection" "422" "$STATUS - $RESPONSE"
    fi
else
    test_result "FAIL" "No valid token for SQL injection test" "Need token" "N/A"
fi

# Test 2.3: Oversized comment field
echo ""
echo "Test 2.3: Comment exceeding 5000 characters"
if [[ -n "$TOKEN" ]]; then
    LONG_COMMENT=$(printf 'A%.0s' {1..5001})
    RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN" \
        -d "{\"reviews\":[{\"shop_id\":\"10001\",\"item_id\":\"20001\",\"rating_id\":\"2\",\"rating_star\":5,\"comment\":\"$LONG_COMMENT\",\"author_username\":\"test\",\"ctime\":1234567890,\"has_media\":false,\"like_count\":0,\"variation\":null}]}")
    STATUS=$(echo $RESPONSE | jq -r '.status // empty')
    if [[ "$STATUS" == "422" ]]; then
        test_result "PASS" "Oversized comment rejected (422)"
    else
        test_result "FAIL" "Should reject comment > 5000 chars" "422" "$STATUS"
    fi
else
    test_result "FAIL" "No valid token" "Need token" "N/A"
fi

# Test 2.4: Invalid rating_star value
echo ""
echo "Test 2.4: Invalid rating_star (outside 1-5 range)"
if [[ -n "$TOKEN" ]]; then
    RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN" \
        -d '{"reviews":[{"shop_id":"10001","item_id":"20001","rating_id":"3","rating_star":6,"comment":"test","author_username":"test","ctime":1234567890,"has_media":false,"like_count":0,"variation":null}]}')
    STATUS=$(echo $RESPONSE | jq -r '.status // empty')
    if [[ "$STATUS" == "422" ]]; then
        test_result "PASS" "Invalid rating_star rejected (422)"
    else
        test_result "FAIL" "Should reject rating_star > 5" "422" "$STATUS"
    fi
else
    test_result "FAIL" "No valid token" "Need token" "N/A"
fi

###############################################################################
# 3. RATE LIMITING TESTS
###############################################################################

echo ""
echo "=== 3. Rate Limiting ==="
echo ""

# Test 3.1: Register rate limit (5 requests/60s)
echo "Test 3.1: Register rate limit (attempt 6 requests)"
SUCCESS_COUNT=0
for i in {1..6}; do
    RESPONSE=$(curl -s -X POST "$API_BASE/auth/register" \
        -H "Content-Type: application/json" \
        -d "{\"email\":\"ratelimit${i}@test.com\",\"password\":\"SecurePass123\"}")
    STATUS=$(echo $RESPONSE | jq -r '.status // empty')
    if [[ "$STATUS" == "429" ]]; then
        test_result "PASS" "Rate limit enforced at request $i (429)"
        break
    elif [[ "$i" -eq 6 ]]; then
        test_result "FAIL" "Rate limit should trigger after 5 requests" "429 on 6th" "Still accepting"
    fi
    sleep 0.5
done

# Test 3.2: Check rate limit headers
echo ""
echo "Test 3.2: Rate limit headers present"
RESPONSE=$(curl -s -i -X POST "$API_BASE/auth/register" \
    -H "Content-Type: application/json" \
    -d '{"email":"headers@test.com","password":"SecurePass123"}' 2>&1)
if echo "$RESPONSE" | grep -qi "x-ratelimit"; then
    test_result "PASS" "Rate limit headers present"
else
    test_result "FAIL" "Should include X-RateLimit headers" "X-RateLimit-*" "Not found"
fi

###############################################################################
# 4. IDEMPOTENCY TESTS
###############################################################################

echo ""
echo "=== 4. Idempotency ==="
echo ""

# Test 4.1: Invalid Idempotency-Key with dots
echo "Test 4.1: Idempotency-Key with invalid characters (dots)"
if [[ -n "$TOKEN" ]]; then
    RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN" \
        -H "Idempotency-Key: invalid.key.with.dots" \
        -d '{"reviews":[{"shop_id":"10001","item_id":"20001","rating_id":"4","rating_star":5,"comment":"test","author_username":"test","ctime":1234567890,"has_media":false,"like_count":0,"variation":null}]}')
    STATUS=$(echo $RESPONSE | jq -r '.status // empty')
    if [[ "$STATUS" == "400" ]]; then
        test_result "PASS" "Invalid Idempotency-Key rejected (400)"
    else
        test_result "FAIL" "Should reject dots in Idempotency-Key" "400" "$STATUS"
    fi
else
    test_result "FAIL" "No valid token" "Need token" "N/A"
fi

# Test 4.2: Valid Idempotency-Key with dashes
echo ""
echo "Test 4.2: Valid Idempotency-Key with dashes"
if [[ -n "$TOKEN" ]]; then
    RESPONSE=$(curl -s -X POST "$API_BASE/reviews/ingest" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN" \
        -H "Idempotency-Key: valid-key-with-dashes" \
        -d '{"reviews":[{"shop_id":"10001","item_id":"20001","rating_id":"5","rating_star":5,"comment":"test","author_username":"test","ctime":1234567890,"has_media":false,"like_count":0,"variation":null}]}')
    STATUS=$(echo $RESPONSE | jq -r '.status // .accepted // empty')
    if [[ "$STATUS" != "400" ]] && [[ "$STATUS" != "422" ]]; then
        test_result "PASS" "Valid Idempotency-Key accepted"
    else
        test_result "FAIL" "Should accept dashes in Idempotency-Key" "200 or 409" "$STATUS"
    fi
else
    test_result "FAIL" "No valid token" "Need token" "N/A"
fi

###############################################################################
# SUMMARY
###############################################################################

echo ""
echo "========================================="
echo "          SECURITY TEST SUMMARY"
echo "========================================="
echo -e "Total Tests:  $TOTAL_TESTS"
echo -e "${GREEN}Passed:       $PASSED_TESTS${NC}"
echo -e "${RED}Failed:       $FAILED_TESTS${NC}"
echo ""

if [ $FAILED_TESTS -eq 0 ]; then
    echo -e "${GREEN}✓ ALL TESTS PASSED${NC}"
    exit 0
else
    PASS_RATE=$((PASSED_TESTS * 100 / TOTAL_TESTS))
    echo -e "${YELLOW}Pass Rate: $PASS_RATE%${NC}"
    exit 1
fi
