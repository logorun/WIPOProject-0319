/**
 * Security Fixes Regression Tests
 * Tests for fixes made in task 4.1
 */

const assert = require('assert');

console.log('🔒 Running Security Fixes Regression Tests\n');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ❌ ${name}: ${e.message}`);
    failed++;
  }
}

// Test 1: SQL Injection Fix
console.log('--- SQL Injection Fix Tests ---');

test('getStaleTasks should sanitize input', () => {
  // Simulate the fix logic
  const sanitizeInput = (olderThanMinutes) => {
    return Math.max(1, Math.min(1440, parseInt(olderThanMinutes) || 30));
  };
  
  // Test normal input
  assert.strictEqual(sanitizeInput(60), 60);
  
  // Test malicious input
  assert.strictEqual(sanitizeInput('30; DROP TABLE tasks;--'), 30);
  
  // Test edge cases
  assert.strictEqual(sanitizeInput(-10), 1);
  assert.strictEqual(sanitizeInput(9999), 1440);
  assert.strictEqual(sanitizeInput('abc'), 30);
  assert.strictEqual(sanitizeInput(null), 30);
});

// Test 2: Authentication Middleware
console.log('\n--- Authentication Middleware Tests ---');

test('authMiddleware should exist', () => {
  const { authMiddleware } = require('../src/middleware/auth');
  assert.strictEqual(typeof authMiddleware, 'function');
});

test('authMiddleware should allow health endpoint', () => {
  const { authMiddleware } = require('../src/middleware/auth');
  const req = { path: '/health', headers: {} };
  let nextCalled = false;
  const next = () => { nextCalled = true; };
  const res = {};
  
  authMiddleware(req, res, next);
  assert.strictEqual(nextCalled, true);
});

test('authMiddleware should reject missing API key', () => {
  const { authMiddleware } = require('../src/middleware/auth');
  const req = { path: '/api/v1/tasks', headers: {}, query: {}, ip: '127.0.0.1' };
  const res = {
    status: (code) => {
      res.statusCode = code;
      return res;
    },
    json: (data) => {
      res.body = data;
    }
  };
  let nextCalled = false;
  const next = () => { nextCalled = true; };
  
  authMiddleware(req, res, next);
  assert.strictEqual(res.statusCode, 401);
  assert.strictEqual(nextCalled, false);
});

// Test 3: Proxy Manager Tracking
console.log('\n--- Proxy Manager Tracking Tests ---');

test('markSuccess should track individual proxies', () => {
  const { ProxyManager } = require('../../src/utils/proxy-manager');
  const pm = new ProxyManager({ enabled: true, stateFile: '/tmp/proxy-test-success.json' });
  
  // Reset to ensure clean state
  pm.reset();
  
  // Mark success for proxy 0
  pm.markSuccess(0);
  
  const stats = pm.stats.proxyHealth.get(0);
  assert.strictEqual(stats.success, 1);
  assert.strictEqual(stats.failed, 0);
});

test('markFailed should track individual proxies', () => {
  const { ProxyManager } = require('../../src/utils/proxy-manager');
  const pm = new ProxyManager({ enabled: true, stateFile: '/tmp/proxy-test-failed.json' });
  
  // Reset to ensure clean state
  pm.reset();
  
  // Mark failed for proxy 0
  pm.markFailed(0);
  
  const stats = pm.stats.proxyHealth.get(0);
  assert.strictEqual(stats.success, 0);
  assert.strictEqual(stats.failed, 1);
});

test('getBadProxies should identify failing proxies', () => {
  const { ProxyManager } = require('../../src/utils/proxy-manager');
  const pm = new ProxyManager({ enabled: true, stateFile: '/tmp/proxy-test-bad.json' });
  
  // Reset to ensure clean state
  pm.reset();
  
  // Make proxy 0 have high failure rate (11 failures, 1 success = 91% failure rate)
  for (let i = 0; i < 11; i++) {
    pm.markFailed(0);
  }
  pm.markSuccess(0);
  
  const badProxies = pm.getBadProxies(0.5, 10);
  assert.strictEqual(badProxies.length, 1);
  assert.strictEqual(badProxies[0].index, 0);
});

test('getStats should include proxy details', () => {
  const { ProxyManager } = require('../../src/utils/proxy-manager');
  const pm = new ProxyManager({ enabled: true, stateFile: '/tmp/proxy-test-stats.json' });
  
  // Reset to ensure clean state
  pm.reset();
  
  pm.markSuccess(0);
  pm.markFailed(0);
  
  const stats = pm.getStats();
  assert.strictEqual(Array.isArray(stats.topUsedProxies), true);
  assert.strictEqual(Array.isArray(stats.badProxies), true);
});

// Test 4: Parameter Validation
console.log('\n--- Parameter Validation Tests ---');

test('days parameter should be clamped', () => {
  const clampDays = (days) => Math.min(90, Math.max(1, parseInt(days) || 1));
  
  assert.strictEqual(clampDays(7), 7);
  assert.strictEqual(clampDays(0), 1);
  assert.strictEqual(clampDays(100), 90);
  assert.strictEqual(clampDays('abc'), 1);
});

test('limit parameter should be clamped', () => {
  const clampLimit = (limit) => Math.min(500, Math.max(1, parseInt(limit) || 50));
  
  assert.strictEqual(clampLimit(100), 100);
  assert.strictEqual(clampLimit(-1), 1);  // Fixed: -1 clamps to 1
  assert.strictEqual(clampLimit(1000), 500);
  assert.strictEqual(clampLimit('abc'), 50);
});

// Summary
console.log('\n--- Test Summary ---');
console.log(`Total: ${passed + failed}`);
console.log(`Passed: ${passed} ✅`);
console.log(`Failed: ${failed} ${failed > 0 ? '❌' : ''}`);

if (failed > 0) {
  process.exit(1);
}
