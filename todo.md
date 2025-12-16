# SentinelChain LLM Payload Parsing Robustness Task

## Problem
LLM payload generation stage may receive responses wrapped in Markdown formatting, causing JSON parsing failures and aborting the stage.

## Goal
Make LLM payload parsing robust by normalizing responses so that valid JSON can be extracted and parsed reliably, without introducing deterministic fallbacks.

## Todo Checklist

- [ ] Explore codebase to find LLM payload generation logic
- [ ] Identify JSON parsing code and error handling
- [ ] Analyze current response handling patterns
- [ ] Implement Markdown detection and removal logic
- [ ] Update JSON parsing to use normalized content
- [ ] Add robust error handling for malformed responses
- [ ] Test the implementation with edge cases
- [ ] Verify no regressions in existing functionality

## Success Criteria
- [ ] LLM responses wrapped in formatting are parsed successfully
- [ ] Invalid or malformed responses still fail safely
- [ ] Payload generation remains strictly LLM-driven
- [ ] No deterministic fallback behavior introduced
- [ ] Error handling and security guarantees maintained

## Constraints
- [ ] Do not assume specific model behavior
- [ ] Do not modify FAAM, attack execution, or AutoFix logic
- [ ] Do not introduce new dependencies
- [ ] Do not include example payloads or hardcoded strings
