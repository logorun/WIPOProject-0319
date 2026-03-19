/**
 * Worker Process - 任务执行进程
 * 
 * 职责:
 * - 从Redis队列获取任务
 * - 执行WIPO查询
 * - 更新任务状态
 * - 心跳上报
 * 
 * @author Reviewer
 * @version 1.0.0
 */

require('dotenv').config();
const { taskDispatcher } = require('../src/services/taskDispatcher');
const { taskDB, cacheDB } = require('../src/models/database');
const { Logger } = require('../src/utils/logger');
const { ProxyManager } = require('../../src/utils/proxy-manager');
const detailScraper = require('../src/services/detailScraper');
const { validateExtendedData } = require('../src/utils/validators');
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const logger = new Logger('worker-process');

// Worker ID (从环境变量获取)
const WORKER_ID = process.env.WORKER_ID || `worker-${Date.now()}`;
const MAX_TASKS = parseInt(process.env.WORKER_MAX_TASKS) || 100;

// 状态
let isRunning = false;
let currentTask = null;
let tasksProcessed = 0;
let shutdownRequested = false;

// 代理管理器初始化
const proxyConfig = {
  enabled: process.env.PROXY_ENABLED !== 'false',
  proxyHost: process.env.PROXY_HOST || '23.148.244.2',
  portStart: parseInt(process.env.PROXY_PORT_START) || 10000,
  portEnd: parseInt(process.env.PROXY_PORT_END) || 10252,
  protocol: process.env.PROXY_PROTOCOL || 'socks5',
  strategy: process.env.PROXY_STRATEGY || 'round-robin',
  cooldownMs: parseInt(process.env.PROXY_COOLDOWN_MS) || 30000,
  stateFile: path.join(__dirname, '../../output/proxy-state-worker.json')
};

const proxyManager = new ProxyManager(proxyConfig);

logger.info('Worker process starting', {
  workerId: WORKER_ID,
  maxTasks: MAX_TASKS,
  proxyEnabled: proxyConfig.enabled
});

/**
 * 工具函数
 */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * 发送消息给Master
 */
function sendMessage(type, data = {}) {
  if (process.send) {
    process.send({ type, workerId: WORKER_ID, ...data });
  }
}

/**
 * 心跳上报
 */
function startHeartbeat() {
  setInterval(() => {
    sendMessage('heartbeat', {
      status: currentTask ? 'busy' : 'idle',
      currentTask: currentTask?.id || null,
      tasksProcessed
    });
  }, 5000);
}

/**
 * 执行查询 (复用现有逻辑)
 */
async function executeQuery(task) {
  const { taskId, trademarks } = task.data || task;
  const results = [];

  logger.info('Starting query execution', { 
    workerId: WORKER_ID, 
    taskId, 
    trademarkCount: trademarks?.length 
  });

  // 更新任务状态为processing
  try {
    await taskDB.updateStatus(taskId, 'processing');
  } catch (err) {
    logger.warn('Failed to update task status', { taskId, error: err.message });
  }

  for (const trademark of (trademarks || [])) {
    if (shutdownRequested) {
      logger.info('Shutdown requested, stopping query execution');
      break;
    }

    try {
      // 获取代理
      const proxyInfo = proxyManager.getNext();
      const proxyEnv = proxyInfo ? { AGENT_BROWSER_PROXY: proxyInfo.url } : {};

      // 执行查询
      const result = await querySingleTrademark(trademark, proxyEnv);

      results.push(result);

      // 标记代理成功
      if (proxyInfo) {
        proxyManager.markSuccess(proxyInfo.index);
      }

      // 更新进度
      await taskDB.updateProgress(taskId, results.length, results.filter(r => r.queryStatus === 'error').length);

      // 间隔
      await sleep(5000 + Math.random() * 2000);

    } catch (error) {
      logger.error('Query failed', { 
        workerId: WORKER_ID,
        trademark, 
        error: error.message 
      });

      results.push({
        trademark,
        queryStatus: 'error',
        error: error.message
      });

      // 标记代理失败
      const proxyInfo = proxyManager.getCurrentProxy();
      if (proxyInfo) {
        proxyManager.markFailed(proxyInfo.index);
      }
    }
  }

  // 更新任务结果
  try {
    await taskDB.update(taskId, {
      status: 'completed',
      results,
      completed_at: new Date().toISOString(),
      progress_processed: results.length,
      progress_failed: results.filter(r => r.queryStatus === 'error').length
    });
  } catch (err) {
    logger.error('Failed to update task results', { taskId, error: err.message });
  }

  return results;
}

/**
 * 查询单个商标
 */
async function querySingleTrademark(trademark, proxyEnv = {}) {
  const cmd = `scrape --url "https://branddb.wipo.int/en/quicksearch?wd=brandName:${encodeURIComponent(trademark)}" --output json`;
  
  try {
    const output = execSync(`agent-browser ${cmd}`, {
      encoding: 'utf-8',
      timeout: 30000,
      env: { ...process.env, ...proxyEnv }
    });

    const data = JSON.parse(output || '{}');
    const records = data.results || [];

    let euRecords = 0;
    let nonEURecords = 0;

    for (const record of records) {
      if (record.office === 'EM' || record.office === 'EU') {
        euRecords++;
      } else {
        nonEURecords++;
      }
    }

    return {
      trademark,
      queryStatus: records.length > 0 ? 'found' : 'not_found',
      totalRecords: records.length,
      euRecords,
      nonEURecords,
      brandName: trademark,
      results: records.slice(0, 10) // 保存前10条
    };
  } catch (error) {
    // 尝试解析错误输出
    try {
      const output = error.stdout || error.message;
      const data = JSON.parse(output);
      if (data.results) {
        return {
          trademark,
          queryStatus: 'found',
          totalRecords: data.results.length,
          euRecords: 0,
          nonEURecords: data.results.length,
          results: data.results.slice(0, 10)
        };
      }
    } catch (parseError) {
      // 解析失败，返回错误
    }

    throw error;
  }
}

/**
 * 处理单个任务
 */
async function processTask(task) {
  const taskId = task.id;

  sendMessage('task_start', { taskId });
  currentTask = task;

  try {
    logger.info('Processing task', { workerId: WORKER_ID, taskId });

    const result = await executeQuery(task);

    sendMessage('task_complete', { taskId, resultCount: result?.length || 0 });
    tasksProcessed++;

    logger.info('Task completed', { 
      workerId: WORKER_ID, 
      taskId, 
      tasksProcessed 
    });

    return result;
  } catch (error) {
    sendMessage('task_error', { taskId, error: error.message });
    
    logger.error('Task failed', { 
      workerId: WORKER_ID, 
      taskId, 
      error: error.message 
    });

    throw error;
  } finally {
    currentTask = null;
  }
}

/**
 * 主循环 - 从taskDispatcher获取任务
 */
async function runTaskLoop() {
  logger.info('Starting task loop', { workerId: WORKER_ID });

  while (isRunning && !shutdownRequested && tasksProcessed < MAX_TASKS) {
    try {
      // 从taskDispatcher获取任务
      const task = await taskDispatcher.dequeue(WORKER_ID, 5);

      if (task) {
        await processTask(task);
      }
    } catch (error) {
      logger.error('Task loop error', { 
        workerId: WORKER_ID, 
        error: error.message 
      });
      await sleep(1000);
    }
  }

  logger.info('Task loop ended', { 
    workerId: WORKER_ID, 
    reason: shutdownRequested ? 'shutdown' : 'max_tasks_reached',
    tasksProcessed 
  });
}

/**
 * 启动Worker
 */
async function start() {
  if (isRunning) {
    logger.warn('Worker already running', { workerId: WORKER_ID });
    return;
  }

  isRunning = true;

  // 注册Worker
  sendMessage('register', { 
    pid: process.pid,
    workerId: WORKER_ID 
  });

  try {
    await taskDispatcher.registerWorker(WORKER_ID, {
      pid: process.pid,
      startTime: Date.now()
    });
  } catch (err) {
    logger.warn('Failed to register with taskDispatcher', { 
      workerId: WORKER_ID, 
      error: err.message 
    });
  }

  // 启动心跳
  startHeartbeat();

  // 开始任务循环
  await runTaskLoop();

  logger.info('Worker stopped', { workerId: WORKER_ID, tasksProcessed });
}

/**
 * 停止Worker
 */
async function stop() {
  logger.info('Worker stopping...', { workerId: WORKER_ID });
  
  shutdownRequested = true;

  // 等待当前任务完成
  while (currentTask) {
    await sleep(500);
  }

  // 注销
  try {
    await taskDispatcher.unregisterWorker(WORKER_ID);
  } catch (err) {
    logger.debug('Failed to unregister', { error: err.message });
  }

  isRunning = false;
}

// 处理Master消息
process.on('message', async (msg) => {
  switch (msg.type) {
    case 'shutdown':
      logger.info('Received shutdown signal', { workerId: WORKER_ID });
      await stop();
      process.exit(0);
      break;

    case 'pause':
      logger.info('Received pause signal', { workerId: WORKER_ID });
      shutdownRequested = true;
      break;

    case 'resume':
      logger.info('Received resume signal', { workerId: WORKER_ID });
      shutdownRequested = false;
      runTaskLoop().catch(err => logger.error('Resume error', { error: err.message }));
      break;

    default:
      logger.debug('Unknown message', { type: msg.type });
  }
});

// 处理未捕获异常
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { 
    workerId: WORKER_ID, 
    error: error.message,
    stack: error.stack 
  });
  
  sendMessage('task_error', { 
    taskId: currentTask?.id, 
    error: error.message 
  });
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { 
    workerId: WORKER_ID, 
    reason: String(reason) 
  });
});

// 启动
if (require.main === module) {
  start().catch(error => {
    logger.error('Worker startup failed', { 
      workerId: WORKER_ID, 
      error: error.message 
    });
    process.exit(1);
  });
}

module.exports = {
  start,
  stop,
  processTask,
  WORKER_ID
};
