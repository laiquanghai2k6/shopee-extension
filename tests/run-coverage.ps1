$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "=== 1. BACKEND LINE & BRANCH COVERAGE (Vitest + v8) ===" -ForegroundColor Cyan
Set-Location (Join-Path $root "backend")
npm.cmd run test:coverage

Write-Host "`n=== 2. AI SERVICE LINE & BRANCH COVERAGE (Python coverage) ===" -ForegroundColor Cyan
Set-Location (Join-Path $root "ai-service")
python -m coverage run --branch --source=. --omit="test_*.py,test.py,scripts/*" -m unittest discover -s . -p "test_*.py"
python -m coverage report -m

Set-Location $root
