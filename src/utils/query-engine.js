/**
 * Optimized Query Engine for WIPO Crawler
 * 
 * Improvements:
 * - Async/await (no blocking execSync)
 * - Concurrent processing with p-limit
 * - SQLite database for caching and results
 * - Optimized retry with exponential backoff
 * - Connection pooling simulation
 */

const { exec } = require('child_process');
const util = require('util');
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const pLimit = require('p-limit');
const { LRUCache } = require('lru-cache');

const { ProxyManager } = require('./proxy-manager');
const { WIPODatabase } = require('./database');

const execAsync = util.promisify(exec);

// ==================== 配置区域 ====================
const CONFIG = {
  // 搜索配置
  maxResultsPerTrademark: 20,
  retryAttempts: 3,
  
  // 并发配置 - 核心优化
  concurrency: 4,              // 并行查询数量
  
  // 延迟配置 - 优化后的延迟
  baseDelay: 1000,             // 基础延迟(优化自3000ms)
  retryBaseDelay: 2000,        // 重试基础延迟
  pageLoadTimeout: 6000,       // 页面加载超时(优化自8000ms)
  resultWaitTimeout: 10000,    // 结果等待超时(优化自15000ms)
  
  // 国家筛选
  euCountries: ['EM', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 
                'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 
                'PT', 'RO', 'SK', 'SI', 'ES', 'SE'],
  
  // 缓存配置
  enableCache: true,
  cacheTtlMs: 24 * 60 * 60 * 1000,  // 24小时
  memoryCacheMax: 500,              // 内存缓存最大条目
  
  // 代理配置
  proxy: {
    enabled: true,
    host: '23.148.244.2',
    portStart: 10000,
    portEnd: 10252,
    protocol: 'socks5',
    strategy: 'round-robin',
    cooldownMs: 5000,             // 优化自30000ms
    rotateOnRetry: true
  }
};

// ==================== 内存缓存 (LRU) ====================
const memoryCache = new LRUCache({
  max: CONFIG.memoryCacheMax,
  ttl: CONFIG.cacheTtlMs
});

// ==================== 数据库实例 ====================
let db = null;

function getDatabase() {
  if (!db) {
    db = new WIPODatabase();
  }
  return db;
}

// ==================== 工具函数 ====================
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 指数退避延迟
 * @param {number} attempt - 尝试次数 (0-based)
 * @param {number} baseMs - 基础延迟
 */
function getBackoffDelay(attempt, baseMs) {
  return baseMs * Math.pow(2, attempt);
}

/**
 * 异步执行 agent-browser 命令
 * @param {string} cmd - 命令
 * @param {number} timeout - 超时(ms)
 * @param {Object} proxyInfo - 代理信息
 */
async function execAgentAsync(cmd, timeout = 30000, proxyInfo = null) {
  const env = { ...process.env };
  
  if (CONFIG.proxy.enabled && proxyInfo) {
    env.AGENT_BROWSER_PROXY = proxyInfo.url;
  }
  
  const { stdout, stderr } = await execAsync(`agent-browser ${cmd}`, { 
    timeout,
    env 
  });
  
  return stdout || stderr || '';
}

/**
 * 检查是否为欧盟国家
 */
function isEUCountry(countryCode) {
  if (!countryCode) return false;
  return CONFIG.euCountries.includes(countryCode.toUpperCase().trim());
}

/**
 * 精确匹配检查
 */
function isExactMatch(resultName, searchTerm) {
  if (!resultName || !searchTerm) return false;
  
  const normalizedResult = resultName.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const normalizedSearch = searchTerm.toUpperCase().replace(/[^A-Z0-9]/g, '');
  
  if (normalizedResult === normalizedSearch) return true;
  
  if (normalizedResult.startsWith(normalizedSearch) || 
      normalizedResult.endsWith(normalizedSearch)) {
    const lengthDiff = Math.abs(normalizedResult.length - normalizedSearch.length);
    if (lengthDiff <= 3) return true;
  }
  
  return false;
}

// ==================== 核心查询函数 (单个商标) ====================
async function querySingleTrademark(trademark, proxyManager) {
  const startTime = Date.now();
  const database = getDatabase();
  
  // 1. 检查内存缓存
  const memCacheKey = `tm:${trademark}`;
  const memCached = memoryCache.get(memCacheKey);
  if (memCached) {
    return { trademark, results: memCached, source: 'memory-cache', duration: Date.now() - startTime };
  }
  
  // 2. 检查数据库缓存
  if (CONFIG.enableCache) {
    const dbCached = database.getCache(trademark, CONFIG.cacheTtlMs);
    if (dbCached) {
      memoryCache.set(memCacheKey, dbCached);
      return { trademark, results: dbCached, source: 'db-cache', duration: Date.now() - startTime };
    }
  }
  
  // 3. 执行实时查询 (带重试)
  let lastError = null;
  let currentProxy = null;
  
  for (let attempt = 0; attempt < CONFIG.retryAttempts; attempt++) {
    try {
      // 获取代理
      if (CONFIG.proxy.enabled) {
        currentProxy = proxyManager.getNextProxy();
      }
      
      if (attempt > 0) {
        const backoffMs = getBackoffDelay(attempt - 1, CONFIG.retryBaseDelay);
        await sleep(backoffMs);
      }
      
      // 打开页面
      await execAgentAsync(
        'open "https://branddb.wipo.int/en/advancedsearch" --json', 
        30000, 
        currentProxy
      );
      await sleep(CONFIG.pageLoadTimeout);
      
      // 获取页面快照
      let snapshot = await execAgentAsync('snapshot', 15000, currentProxy);
      
      // 查找 Brand name 输入框
      const textboxMatch = snapshot.match(/textbox\s*\[ref=([e\d]+)\]/);
      if (!textboxMatch) {
        throw new Error('找不到 Brand name 输入框');
      }
      
      // 输入品牌名称
      const textboxRef = textboxMatch[1].replace('@', '');
      await execAgentAsync(`fill "${textboxRef}" "${trademark}"`, 10000, currentProxy);
      await sleep(500);
      
      // 选择搜索策略
      await execAgentAsync('select "e39" "is matching exact expression"', 10000, currentProxy);
      await sleep(2000);
      
      // 点击 Search 按钮
      await execAgentAsync('click "e10"', 10000, currentProxy);
      await sleep(CONFIG.resultWaitTimeout);
      
      // 获取结果并滚动
      snapshot = await execAgentAsync('snapshot', 15000, currentProxy);
      
      // 滚动查看更多结果
      for (let scroll = 0; scroll < 3; scroll++) {
        await execAgentAsync('scroll down 800', 5000, currentProxy);
        await sleep(2000);
      }
      
      snapshot = await execAgentAsync('snapshot', 15000, currentProxy);
      
      // 解析结果
      const results = parseResults(snapshot, trademark);
      
      // 标记代理成功
      if (currentProxy) {
        proxyManager.markSuccess(currentProxy.index);
      }
      
      // 缓存结果
      if (CONFIG.enableCache && results.length > 0) {
        database.setCache(trademark, results, CONFIG.cacheTtlMs);
        memoryCache.set(memCacheKey, results);
      }
      
      return { 
        trademark, 
        results, 
        source: 'live',
        duration: Date.now() - startTime,
        proxy: currentProxy?.port
      };
      
    } catch (error) {
      lastError = error;
      if (currentProxy) {
        proxyManager.markFailed(currentProxy.index);
      }
    }
  }
  
  // 所有重试失败
  return { 
    trademark, 
    results: [], 
    source: 'error',
    error: lastError?.message,
    duration: Date.now() - startTime
  };
}

/**
 * 解析搜索结果
 */
function parseResults(snapshot, trademark) {
  const results = [];
  const lines = snapshot.split('\n');
  
  for (let i = 0; i < lines.length && results.length < CONFIG.maxResultsPerTrademark; i++) {
    const line = lines[i];
    
    const brandMatch = line.match(/link\s*"([^"]+)".*\[ref=([e\d]+)\]/);
    if (brandMatch) {
      const brandName = brandMatch[1].trim();
      
      if (isExactMatch(brandName, trademark)) {
        const result = {
          trademark: trademark,
          fullName: brandName,
          status: '',
          country: '',
          regNo: '',
          regDate: ''
        };
        
        // 查找后续信息
        for (let j = i + 1; j < Math.min(i + 40, lines.length); j++) {
          const detail = lines[j];
          
          const countryPatterns = [
            /Country of [Oo]rigin[:\s]+([A-Z]{2})/,
            /Country[:\s]+([A-Z]{2})/,
            /Country of [Oo]rigin.*?([A-Z]{2})/,
            /Owner.*?([A-Z]{2})/,
            /gridcell.*?([A-Z]{2})/
          ];
          
          for (const pattern of countryPatterns) {
            const match = detail.match(pattern);
            if (match && !result.country) {
              result.country = match[1];
              break;
            }
          }
          
          const statusMatch = detail.match(/Status[:\s]+(Registered|Pending|Expired|Refused|Published|Withdrawn)/i);
          if (statusMatch && !result.status) {
            result.status = statusMatch[1];
          }
          
          const regMatch = detail.match(/Number[:\s]+([A-Z0-9-]+)/) || 
                          detail.match(/Number[:\s]+([M]\d+)/);
          if (regMatch && !result.regNo) {
            result.regNo = regMatch[1];
          }
          
          const dateMatch = detail.match(/(\d{4}[/-]\d{2}[/-]\d{2})/);
          if (dateMatch && !result.regDate) {
            result.regDate = dateMatch[1];
          }
          
          if (result.country && result.status) break;
        }
        
        if (isEUCountry(result.country)) {
          results.push(result);
        }
      }
    }
  }
  
  return results;
}

// ==================== 批处理引擎 ====================
async function batchQuery(trademarks, options = {}) {
  const {
    concurrency = CONFIG.concurrency,
    batchId = `batch-${Date.now()}`,
    onProgress = null
  } = options;
  
  const proxyManager = new ProxyManager(CONFIG.proxy);
  const database = getDatabase();
  const limit = pLimit(concurrency);
  
  console.log(`🚀 批量查询开始 [${batchId}]`);
  console.log(`   商标数量: ${trademarks.length}`);
  console.log(`   并发数: ${concurrency}`);
  console.log(`   预计时间: ~${Math.ceil(trademarks.length * 15 / concurrency)}s`);
  console.log('');
  
  const startTime = Date.now();
  let completed = 0;
  const results = [];
  
  // 创建并发任务
  const tasks = trademarks.map((trademark, index) => 
    limit(async () => {
      // 基础延迟（错峰请求）
      if (index > 0 && index % concurrency === 0) {
        await sleep(CONFIG.baseDelay);
      }
      
      const result = await querySingleTrademark(trademark, proxyManager);
      completed++;
      
      // 存储结果到数据库
      if (result.results.length > 0) {
        database.insertResults(result.results, batchId);
      } else {
        database.insertResults([{
          trademark: trademark,
          fullName: '',
          status: result.error ? 'Error' : 'Not Found',
          country: '',
          regNo: '',
          regDate: '',
          source: result.source
        }], batchId);
      }
      
      // 更新进度
      database.updateProgress(batchId, index, trademarks.length, completed);
      
      // 回调
      if (onProgress) {
        onProgress({
          completed,
          total: trademarks.length,
          current: trademark,
          result
        });
      }
      
      // 控制台输出
      const pct = Math.round((completed / trademarks.length) * 100);
      const avgTime = Math.round((Date.now() - startTime) / completed);
      console.log(`[${completed}/${trademarks.length}] ${pct}% | ${trademark} | ${result.source} | ${result.duration}ms | 代理:${result.proxy || 'none'}`);
      
      return result;
    })
  );
  
  const allResults = await Promise.all(tasks);
  
  // 汇总统计
  const duration = Date.now() - startTime;
  const stats = {
    total: trademarks.length,
    live: allResults.filter(r => r.source === 'live').length,
    memoryCache: allResults.filter(r => r.source === 'memory-cache').length,
    dbCache: allResults.filter(r => r.source === 'db-cache').length,
    errors: allResults.filter(r => r.source === 'error').length,
    avgDuration: Math.round(allResults.reduce((a, r) => a + r.duration, 0) / allResults.length),
    totalDuration: duration,
    throughput: (trademarks.length / (duration / 1000)).toFixed(2)
  };
  
  console.log('\n📊 批处理完成');
  console.log(`   总耗时: ${duration}ms (${(duration/1000).toFixed(1)}s)`);
  console.log(`   实时查询: ${stats.live}`);
  console.log(`   内存缓存: ${stats.memoryCache}`);
  console.log(`   数据库缓存: ${stats.dbCache}`);
  console.log(`   错误: ${stats.errors}`);
  console.log(`   平均耗时: ${stats.avgDuration}ms`);
  console.log(`   吞吐量: ${stats.throughput} 商标/秒`);
  
  return { results: allResults, stats, batchId };
}

// ==================== 导出 ====================
module.exports = {
  querySingleTrademark,
  batchQuery,
  CONFIG,
  getDatabase,
  memoryCache
};
